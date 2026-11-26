import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { prisma } from "@/lib/prisma";
import { closeAllQueues } from "@/jobs/queue";
import { handleWebhookDeliver } from "@/jobs/handlers/webhook-deliver";
import { dispatchWebhookEvent, createWebhook } from "@/services/webhook-service";
import { assertWebhookUrlAllowed, postWebhook, signWebhookBody, WebhookUrlNotAllowedError } from "@/services/webhook-transport";
import { transitionClaimStatus } from "@/services/claim-service";

/**
 * Outgoing webhooks against a real database and a real HTTP receiver on
 * this machine. Webhooks existed before this, but nothing ever dispatched
 * an event, a redirect from the receiver was followed (to anywhere,
 * internal addresses included), and a failed attempt was counted twice.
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
  let okUrl: string;
  let failingUrl: string;
  let redirectingUrl: string;

  beforeAll(async () => {
    okUrl = await ok.start();
    failingUrl = await failing.start();
    redirectTo = `${await target.start()}/internal-only`;
    redirectingUrl = await redirecting.start();
    tenantId = (await prisma.tenant.create({ data: { name: `WH ${suffix}`, slug: `wh-int-${suffix}` } })).id;
    otherTenantId = (await prisma.tenant.create({ data: { name: `WH B ${suffix}`, slug: `wh-int-b-${suffix}` } })).id;
    adminId = (await prisma.user.create({ data: { email: `wh-admin-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
  });

  afterAll(async () => {
    const tenants = [tenantId, otherTenantId];
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { id: adminId } });
    await Promise.all([ok.close(), failing.close(), target.close(), redirecting.close()]);
    await closeAllQueues();
  });

  beforeEach(() => {
    for (const r of [ok, failing, target, redirecting]) r.received.length = 0;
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
});
