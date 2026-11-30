import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { Queue } from "bullmq";
import { prisma } from "@/lib/prisma";
import { config } from "@/lib/config";
import { closeAllQueues, webhookDeliverQueue, getRedisConnection, QUEUE_NAMES } from "@/jobs/queue";
import { handleWebhookDeliver } from "@/jobs/handlers/webhook-deliver";
import { dispatchWebhookEvent, createWebhook, listWebhooks, listDeliveries, sendTestDelivery, redeliver, deleteWebhook, WebhookDisabledError } from "@/services/webhook-service";
import { assertWebhookUrlAllowed, postWebhook, signWebhookBody, WebhookUrlNotAllowedError } from "@/services/webhook-transport";
import { transitionClaimStatus } from "@/services/claim-service";
import { isTestQueuePrefix, removeQueueKeys } from "@/test/queue-isolation";

/**
 * Outgoing webhooks against a real database and a real HTTP receiver on
 * this machine. Webhooks existed before this, but nothing ever dispatched
 * an event, a redirect from the receiver was followed (to anywhere,
 * internal addresses included), and a failed attempt was counted twice.
 *
 * Jobs go to this file's own queues (QUEUE_PREFIX, src/test/setup-queues.ts):
 * no worker running alongside picks them up and sends them, and the jobs
 * this file queued are removed one by one at the end.
 */

interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function receiver(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_q, s) => s.end("ok")) {
  const received: Received[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf-8") });
      handler(req, res);
    });
  });
  return {
    received,
    async start() {
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe("Outgoing webhooks (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let otherTenantId: string;
  let adminId: string;
  const ok = receiver();
  const failing = receiver((_q, s) => {
    s.statusCode = 500;
    s.end("nope");
  });
  const target = receiver();
  let redirectTo = "";
  const redirecting = receiver((_q, s) => {
    s.statusCode = 302;
    s.setHeader("location", redirectTo);
    s.end();
  });
  // Fails the first request of each delivery, accepts the next one.
  const seen = new Set<string>();
  const flaky = receiver((req, s) => {
    const id = String(req.headers["x-claimai-delivery"]);
    s.statusCode = seen.has(id) ? 200 : 503;
    seen.add(id);
    s.end();
  });
  let okUrl: string;
  let failingUrl: string;
  let redirectingUrl: string;
  let flakyUrl: string;

  /** This file's jobs in its own delivery queue, by delivery. */
  async function queuedDeliveryJobs() {
    const jobs = await webhookDeliverQueue.getJobs(["waiting", "delayed", "prioritized"]);
    return jobs.filter((j) => j !== undefined);
  }

  beforeAll(async () => {
    okUrl = await ok.start();
    failingUrl = await failing.start();
    redirectTo = `${await target.start()}/internal-only`;
    redirectingUrl = await redirecting.start();
    flakyUrl = await flaky.start();
    tenantId = (await prisma.tenant.create({ data: { name: `WH ${suffix}`, slug: `wh-int-${suffix}` } })).id;
    otherTenantId = (await prisma.tenant.create({ data: { name: `WH B ${suffix}`, slug: `wh-int-b-${suffix}` } })).id;
    adminId = (await prisma.user.create({ data: { email: `wh-admin-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
  });

  afterAll(async () => {
    // Remove exactly the jobs this file queued (its own queue only).
    for (const job of await queuedDeliveryJobs()) await job.remove();
    expect(await queuedDeliveryJobs()).toHaveLength(0);
    const tenants = [tenantId, otherTenantId];
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { id: adminId } });
    await Promise.all([ok.close(), failing.close(), target.close(), redirecting.close(), flaky.close()]);
    await closeAllQueues();
  });

  beforeEach(() => {
    for (const r of [ok, failing, target, redirecting, flaky]) r.received.length = 0;
  });

  async function webhookTo(url: string, events: string[] = ["claim.status_changed"], tenant = tenantId) {
    return prisma.webhook.create({ data: { tenantId: tenant, url, secret: `secret-${crypto.randomUUID()}`, events } });
  }

  async function deliveryFor(webhookId: string, payload: Record<string, unknown> = { claim: { id: "c1" } }) {
    return prisma.webhookDelivery.create({ data: { webhookId, event: "claim.status_changed", payload: payload as never } });
  }

  describe("delivery", () => {
    it("signs the body, names the delivery, and records the success once", async () => {
      const webhook = await webhookTo(`${okUrl}/hook`);
      const delivery = await deliveryFor(webhook.id);
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 8 });

      expect(ok.received).toHaveLength(1);
      const { headers, body } = ok.received[0];
      expect(headers["x-claimai-delivery"]).toBe(delivery.id);
      expect(headers["x-claimai-event"]).toBe("claim.status_changed");
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(headers["x-claimai-signature"]))!;
      expect(v1).toBe(signWebhookBody(webhook.secret, Number(t), body));
      expect(Math.abs(Date.now() / 1000 - Number(t))).toBeLessThan(60);
      expect(JSON.parse(body)).toMatchObject({ id: delivery.id, event: "claim.status_changed", data: { claim: { id: "c1" } } });

      const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(after).toMatchObject({ status: "DELIVERED", attempts: 1, responseStatus: 200, lastError: null });
      expect(after.deliveredAt).not.toBeNull();
    });

    it("counts a failed attempt once, keeps it RETRYING, and FAILED after the last attempt", async () => {
      const webhook = await webhookTo(failingUrl);
      const delivery = await deliveryFor(webhook.id);

      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 2 })).rejects.toThrow();
      let after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(after).toMatchObject({ status: "RETRYING", attempts: 1, responseStatus: 500 });
      expect(after.lastError).toContain("HTTP 500");

      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 2, max: 2 })).rejects.toThrow();
      after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(after).toMatchObject({ status: "FAILED", attempts: 2 });
    });

    it("never follows a redirect — the target it points to is not contacted", async () => {
      const webhook = await webhookTo(redirectingUrl);
      const delivery = await deliveryFor(webhook.id);
      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 1 })).rejects.toThrow();

      expect(redirecting.received).toHaveLength(1);
      expect(target.received).toHaveLength(0);
      const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(after).toMatchObject({ status: "FAILED", responseStatus: 302 });
      expect(after.lastError).toContain("Weiterleitung");
    });

    it("refuses an internal or metadata address before connecting, even if it was stored", async () => {
      for (const url of ["http://169.254.169.254/latest/meta-data", "http://10.20.30.40/hook"]) {
        const webhook = await webhookTo(url);
        const delivery = await deliveryFor(webhook.id);
        await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 1 })).rejects.toThrow();
        const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
        expect(after).toMatchObject({ status: "FAILED", responseStatus: null, attempts: 1 });
        expect(after.lastError).toContain("nicht erlaubt");
      }
    });

    it("does not send a delivery twice once it was delivered", async () => {
      const webhook = await webhookTo(okUrl);
      const delivery = await deliveryFor(webhook.id);
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id });
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id });
      expect(ok.received).toHaveLength(1);
    });
  });

  describe("URL rules", () => {
    it("refuses internal addresses and credentials in the URL when a webhook is created", async () => {
      await expect(createWebhook(tenantId, adminId, "http://192.168.1.10/hook", ["claim.created"])).rejects.toBeInstanceOf(WebhookUrlNotAllowedError);
      await expect(assertWebhookUrlAllowed("https://user:pass@example.com/hook")).rejects.toBeInstanceOf(WebhookUrlNotAllowedError);
      await expect(assertWebhookUrlAllowed("not a url")).rejects.toBeInstanceOf(WebhookUrlNotAllowedError);
    });

    it("refuses to connect to a private address given as the target directly", async () => {
      await expect(postWebhook(new URL("http://10.0.0.1/hook"), "{}", {})).rejects.toBeInstanceOf(WebhookUrlNotAllowedError);
    });
  });

  describe("dispatch", () => {
    it("reaches only enabled webhooks of the tenant that subscribe to the event", async () => {
      const subscribed = await webhookTo(okUrl, ["claim.status_changed"]);
      const otherEvent = await webhookTo(okUrl, ["claim.created"]);
      const disabled = await prisma.webhook.update({ where: { id: (await webhookTo(okUrl)).id }, data: { enabled: false } });
      const foreign = await webhookTo(okUrl, ["claim.status_changed"], otherTenantId);

      await dispatchWebhookEvent(tenantId, "claim.status_changed", { claim: { id: "x" } });
      const count = (id: string) => prisma.webhookDelivery.count({ where: { webhookId: id } });
      expect(await count(subscribed.id)).toBe(1);
      expect(await count(otherEvent.id)).toBe(0);
      expect(await count(disabled.id)).toBe(0);
      expect(await count(foreign.id)).toBe(0);
    });

    it("a status change emits status_changed and closed, without personal data", async () => {
      await prisma.webhook.deleteMany({ where: { tenantId } });
      const webhook = await webhookTo(okUrl, ["claim.status_changed", "claim.closed"]);
      const customer = await prisma.customer.create({
        data: { tenantId, firstName: "Erika", lastName: "Muster", email: `erika-${suffix}@example.invalid` },
      });
      const claim = await prisma.claim.create({
        data: {
          tenantId,
          customerId: customer.id,
          claimNumber: `WH-${suffix}`,
          claimType: "Hausrat",
          description: "Wasserschaden bei Erika Muster, Musterweg 3",
          incidentDate: new Date(),
          status: "APPROVED",
        },
      });

      await transitionClaimStatus(tenantId, claim.id, "CLOSED", { actorUserId: adminId, reason: "Erledigt mit Frau Muster." });

      const deliveries = await prisma.webhookDelivery.findMany({ where: { webhookId: webhook.id }, orderBy: { event: "asc" } });
      expect(deliveries.map((d) => d.event)).toEqual(["claim.closed", "claim.status_changed"]);
      for (const d of deliveries) {
        expect(d.payload).toEqual({ claim: { id: claim.id, number: claim.claimNumber, status: "CLOSED" }, previousStatus: "APPROVED" });
        expect(JSON.stringify(d.payload)).not.toMatch(/Muster|Erika|Wasserschaden|Erledigt/);
      }
    });
  });

  describe("own job queue", () => {
    it("queues deliveries in this file's own queue, with the retry policy", async () => {
      expect(isTestQueuePrefix(config.QUEUE_PREFIX)).toBe(true);
      expect(webhookDeliverQueue.opts.prefix).toBe(config.QUEUE_PREFIX);
      const webhook = await webhookTo(okUrl, ["claim.created"]);
      await dispatchWebhookEvent(tenantId, "claim.created", { claim: { id: "q1" } });
      const delivery = await prisma.webhookDelivery.findFirstOrThrow({ where: { webhookId: webhook.id } });
      const job = (await queuedDeliveryJobs()).find((j) => j.data.webhookDeliveryId === delivery.id);
      expect(job).toBeDefined();
      // Eight attempts, exponential backoff from 30 s (docs/WEBHOOKS.md).
      expect(job!.opts.attempts).toBe(8);
      expect(job!.opts.backoff).toEqual({ type: "exponential", delay: 30_000 });
      // Nothing consumed it: no worker of another test or of a dev setup sees this queue.
      expect(ok.received).toHaveLength(0);
    });

    it("removes only its own queue's keys, never those of a queue running in parallel", async () => {
      const otherPrefix = `test-parallel-${crypto.randomBytes(4).toString("hex")}`;
      const other = new Queue(QUEUE_NAMES.webhookDeliver, { connection: getRedisConnection(), prefix: otherPrefix });
      const scratchPrefix = `test-scratch-${crypto.randomBytes(4).toString("hex")}`;
      const scratch = new Queue(QUEUE_NAMES.webhookDeliver, { connection: getRedisConnection(), prefix: scratchPrefix });
      try {
        await other.add("deliver", { webhookDeliveryId: "of-another-test" });
        await scratch.add("deliver", { webhookDeliveryId: "to-be-removed" });
        expect(await removeQueueKeys(scratchPrefix)).toBeGreaterThan(0);
        expect(await scratch.getJobCounts("waiting")).toEqual({ waiting: 0 });
        expect(await other.getJobCounts("waiting")).toEqual({ waiting: 1 });
        // The shared queues are never a test prefix; a harmless name is used for the refusal itself.
        expect(isTestQueuePrefix("bull")).toBe(false);
        await expect(removeQueueKeys(`shared-${crypto.randomBytes(4).toString("hex")}`)).rejects.toThrow(/non-test prefix/);
      } finally {
        await other.obliterate({ force: true });
        await Promise.all([other.close(), scratch.close()]);
      }
    });
  });

  describe("disabled webhooks", () => {
    it("sends nothing to a webhook disabled after the event was queued, and says why", async () => {
      const webhook = await webhookTo(okUrl);
      const delivery = await deliveryFor(webhook.id);
      await prisma.webhook.update({ where: { id: webhook.id }, data: { enabled: false } });
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 8 });
      expect(ok.received).toHaveLength(0);
      const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(after).toMatchObject({ status: "FAILED", attempts: 0, responseStatus: null, deliveredAt: null });
      expect(after.lastError).toContain("deaktiviert");
    });

    it("keeps the last real answer in the log when the webhook is disabled during retries", async () => {
      const webhook = await webhookTo(failingUrl);
      const delivery = await deliveryFor(webhook.id);
      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 8 })).rejects.toThrow();
      await prisma.webhook.update({ where: { id: webhook.id }, data: { enabled: false } });
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 2, max: 8 });
      expect(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).toMatchObject({ status: "FAILED", attempts: 1, responseStatus: 500 });
    });

    it("refuses a test event or a resend to a disabled webhook instead of queuing it", async () => {
      const webhook = await webhookTo(okUrl);
      const delivery = await deliveryFor(webhook.id);
      await prisma.webhook.update({ where: { id: webhook.id }, data: { enabled: false } });
      const jobsBefore = (await queuedDeliveryJobs()).length;
      await expect(sendTestDelivery(tenantId, webhook.id)).rejects.toBeInstanceOf(WebhookDisabledError);
      await expect(redeliver(tenantId, webhook.id, delivery.id)).rejects.toBeInstanceOf(WebhookDisabledError);
      expect((await queuedDeliveryJobs()).length).toBe(jobsBefore);
      expect(await prisma.webhookDelivery.count({ where: { webhookId: webhook.id } })).toBe(1);
    });

    it("queues no event for a disabled webhook", async () => {
      const webhook = await prisma.webhook.update({ where: { id: (await webhookTo(okUrl, ["claim.updated"])).id }, data: { enabled: false } });
      expect(await dispatchWebhookEvent(tenantId, "claim.updated", { claim: { id: "d1" } })).toBe(0);
      expect(await prisma.webhookDelivery.count({ where: { webhookId: webhook.id } })).toBe(0);
    });
  });

  describe("retries", () => {
    it("a later attempt sends the same delivery id and body and records the success", async () => {
      const webhook = await webhookTo(flakyUrl);
      const delivery = await deliveryFor(webhook.id, { claim: { id: "r1" } });
      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 8 })).rejects.toThrow();
      expect(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).toMatchObject({ status: "RETRYING", attempts: 1, responseStatus: 503 });

      await handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 2, max: 8 });
      expect(flaky.received).toHaveLength(2);
      const [first, second] = flaky.received;
      expect(second.headers["x-claimai-delivery"]).toBe(first.headers["x-claimai-delivery"]);
      expect(JSON.parse(second.body)).toEqual(JSON.parse(first.body));
      const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(after).toMatchObject({ status: "DELIVERED", attempts: 2, responseStatus: 200, lastError: null });
    });

    it("a failed delivery can be sent again: back to pending, queued with the retry policy", async () => {
      const webhook = await webhookTo(failingUrl);
      const delivery = await deliveryFor(webhook.id);
      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 1 })).rejects.toThrow();
      expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status).toBe("FAILED");

      expect(await redeliver(tenantId, webhook.id, delivery.id)).not.toBeNull();
      expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status).toBe("PENDING");
      const job = (await queuedDeliveryJobs()).find((j) => j.data.webhookDeliveryId === delivery.id);
      expect(job?.opts.attempts).toBe(8);
    });
  });

  describe("other tenants", () => {
    it("cannot read, test, resend or delete a tenant's webhook and deliveries — and change nothing trying", async () => {
      const webhook = await webhookTo(failingUrl);
      const delivery = await deliveryFor(webhook.id);
      await expect(handleWebhookDeliver({ webhookDeliveryId: delivery.id }, { number: 1, max: 1 })).rejects.toThrow();
      const jobsBefore = (await queuedDeliveryJobs()).length;
      const deliveriesBefore = await prisma.webhookDelivery.count({ where: { webhookId: webhook.id } });

      expect(await listDeliveries(otherTenantId, webhook.id)).toBeNull();
      expect(await sendTestDelivery(otherTenantId, webhook.id)).toBeNull();
      expect(await redeliver(otherTenantId, webhook.id, delivery.id)).toBeNull();
      expect(await deleteWebhook(otherTenantId, adminId, webhook.id)).toBe(false);
      expect((await listWebhooks(otherTenantId)).map((w) => w.id)).not.toContain(webhook.id);

      expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status).toBe("FAILED");
      expect(await prisma.webhookDelivery.count({ where: { webhookId: webhook.id } })).toBe(deliveriesBefore);
      expect((await queuedDeliveryJobs()).length).toBe(jobsBefore);
      expect(await prisma.webhook.count({ where: { id: webhook.id } })).toBe(1);
    });

    it("cannot resend a delivery of another webhook by pairing it with its own webhook id", async () => {
      const own = await webhookTo(okUrl, ["claim.status_changed"], otherTenantId);
      const victim = await webhookTo(failingUrl);
      const delivery = await deliveryFor(victim.id);
      expect(await redeliver(otherTenantId, own.id, delivery.id)).toBeNull();
      expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status).toBe("PENDING");
    });
  });

  describe("signing secret", () => {
    it("is returned once at creation, separately, and appears in no read, audit entry or delivery", async () => {
      const { webhook, secret } = await createWebhook(tenantId, adminId, `${okUrl}/secret`, ["claim.created"]);
      expect(secret.length).toBeGreaterThanOrEqual(40);
      expect(Object.keys(webhook)).not.toContain("secret");
      expect(JSON.stringify(webhook)).not.toContain(secret);
      expect(JSON.stringify(await listWebhooks(tenantId))).not.toContain(secret);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "WEBHOOK_CREATED", targetId: webhook.id } });
      expect(JSON.stringify(audit)).not.toContain(secret);

      const delivery = await deliveryFor(webhook.id);
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id });
      const sent = ok.received[0];
      expect(JSON.stringify(sent.headers) + sent.body).not.toContain(secret);
      expect(JSON.stringify(await listDeliveries(tenantId, webhook.id))).not.toContain(secret);
    });

    it("signs so that only the holder of this webhook's secret can verify the body", async () => {
      const webhook = await webhookTo(okUrl);
      const delivery = await deliveryFor(webhook.id);
      await handleWebhookDeliver({ webhookDeliveryId: delivery.id });
      const { headers, body } = ok.received[0];
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(headers["x-claimai-signature"]))!;
      expect(v1).toBe(signWebhookBody(webhook.secret, Number(t), body));
      expect(v1).not.toBe(signWebhookBody(`${webhook.secret}x`, Number(t), body));
      expect(v1).not.toBe(signWebhookBody(webhook.secret, Number(t), body.replace("claim", "clam")));
      expect(v1).not.toBe(signWebhookBody(webhook.secret, Number(t) + 1, body));
    });
  });
});
