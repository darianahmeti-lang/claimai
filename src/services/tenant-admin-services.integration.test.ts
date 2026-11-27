import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  createWebhook,
  deleteWebhook,
  listWebhooks,
  listDeliveries,
  sendTestDelivery,
  redeliver,
  dispatchWebhookEvent,
  claimEventData,
} from "@/services/webhook-service";
import { WebhookUrlNotAllowedError } from "@/services/webhook-transport";
import { createMessage, listCustomerVisibleMessages } from "@/services/message-service";
import { createRule, updateRule, listRules } from "@/services/rules-service";
import { ForbiddenError } from "@/server/tenant-context";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Tenant-managed settings and claim messages: webhooks (URL safety, other
 * tenants' webhooks and deliveries out of reach, no personal data in event
 * payloads), messages (internal notes stay internal) and rules (validated
 * DSL, tenant-scoped). Public IP literals are used so no DNS is needed;
 * nothing is actually delivered (the worker is not part of this test).
 */
describe("Webhooks, messages and rules (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const tenants: string[] = [];
  let a: string, b: string, actor: string, claimA: string, claimB: string;

  beforeAll(async () => {
    a = (await prisma.tenant.create({ data: { name: `Admin A ${suffix}`, slug: `adm-a-${suffix}` } })).id;
    b = (await prisma.tenant.create({ data: { name: `Admin B ${suffix}`, slug: `adm-b-${suffix}` } })).id;
    tenants.push(a, b);
    actor = (await prisma.user.create({ data: { email: `adm-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
    for (const t of tenants) {
      const customer = await prisma.customer.create({ data: { tenantId: t, firstName: "Nina", lastName: "Nachricht", email: `adm-c-${t.slice(0, 6)}-${suffix}@example.invalid` } });
      const c = await prisma.claim.create({
        data: { tenantId: t, customerId: customer.id, claimNumber: `ADM-${suffix}-${t.slice(0, 4)}`, claimType: "Reise", incidentDate: new Date("2026-04-01"), description: "Synthetisch." },
      });
      if (t === a) claimA = c.id;
      else claimB = c.id;
    }
  });

  afterAll(async () => {
    const hooks = await prisma.webhook.findMany({ where: { tenantId: { in: tenants } }, select: { id: true } });
    await prisma.webhookDelivery.deleteMany({ where: { webhookId: { in: hooks.map((h) => h.id) } } });
    await prisma.webhook.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.rule.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.message.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.user.delete({ where: { id: actor } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  describe("webhooks", () => {
    it("refuses internal, metadata and disguised internal addresses", async () => {
      for (const url of ["https://10.0.0.1/hook", "https://169.254.169.254/latest", "https://[::ffff:127.0.0.1]/hook", "https://[fd00:ec2::254]/", "https://user:pw@93.184.216.34/hook"]) {
        await expect(createWebhook(a, actor, url, ["claim.created"]), url).rejects.toBeInstanceOf(WebhookUrlNotAllowedError);
      }
      expect(await prisma.webhook.count({ where: { tenantId: a } })).toBe(0);
    });

    it("keeps each tenant's webhooks, deliveries and secrets to itself", async () => {
      const { webhook: hookA, secret } = await createWebhook(a, actor, "https://93.184.216.34/hook-a", ["claim.created"]);
      const { webhook: hookB } = await createWebhook(b, actor, "https://93.184.216.34/hook-b", ["claim.created"]);
      expect(secret.length).toBeGreaterThan(30);

      const listed = await listWebhooks(a);
      expect(listed.map((w) => w.id)).toEqual([hookA.id]);
      expect(JSON.stringify(listed)).not.toContain(secret);

      // Tenant A cannot reach tenant B's webhook in any way.
      expect(await listDeliveries(a, hookB.id)).toBeNull();
      expect(await sendTestDelivery(a, hookB.id)).toBeNull();
      expect(await deleteWebhook(a, actor, hookB.id)).toBe(false);
      expect(await prisma.webhook.count({ where: { id: hookB.id } })).toBe(1);

      const test = await sendTestDelivery(b, hookB.id);
      expect(test).not.toBeNull();
      expect(await redeliver(a, hookB.id, test!.id)).toBeNull();
      expect(await redeliver(a, hookA.id, test!.id)).toBeNull(); // own webhook id, foreign delivery
      expect(await redeliver(b, hookB.id, test!.id)).not.toBeNull();

      expect(await deleteWebhook(a, actor, hookA.id)).toBe(true);
      expect(await prisma.auditLog.count({ where: { tenantId: a, action: "WEBHOOK_DELETED", targetId: hookA.id } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { tenantId: a, action: "WEBHOOK_DELETED", targetId: hookB.id } })).toBe(0);
    });

    it("sends events only to the tenant's enabled, subscribed webhooks, without personal data", async () => {
      const { webhook: on } = await createWebhook(a, actor, "https://93.184.216.34/on", ["claim.status_changed"]);
      await createWebhook(a, actor, "https://93.184.216.34/other-event", ["claim.created"]);
      const { webhook: off } = await createWebhook(a, actor, "https://93.184.216.34/off", ["claim.status_changed"]);
      await prisma.webhook.update({ where: { id: off.id }, data: { enabled: false } });
      await createWebhook(b, actor, "https://93.184.216.34/b", ["claim.status_changed"]);

      const data = claimEventData({ id: claimA, claimNumber: "ADM-1", status: "APPROVED" }, { from: "MANUAL_REVIEW" });
      expect(Object.keys(data.claim).sort()).toEqual(["id", "number", "status"]);
      expect(await dispatchWebhookEvent(a, "claim.status_changed", data)).toBe(1);
      const deliveries = await prisma.webhookDelivery.findMany({ where: { event: "claim.status_changed", webhook: { tenantId: { in: tenants } } } });
      expect(deliveries.map((d) => d.webhookId)).toEqual([on.id]);
      expect(JSON.stringify(deliveries[0].payload)).not.toMatch(/Nina|Nachricht|example\.invalid|Synthetisch/);
    });
  });

  describe("messages", () => {
    it("never writes to another tenant's claim", async () => {
      await expect(createMessage(a, claimB, "AGENT", actor, { body: "Fremd", visibility: "INTERNAL" })).rejects.toBeInstanceOf(ForbiddenError);
      expect(await prisma.message.count({ where: { claimId: claimB } })).toBe(0);
    });

    it("lets no policyholder write an internal note, and shows them none", async () => {
      await expect(createMessage(a, claimA, "CUSTOMER", null, { body: "Intern?", visibility: "INTERNAL" })).rejects.toBeInstanceOf(ForbiddenError);
      await createMessage(a, claimA, "AGENT", actor, { body: "Nur für das Team", visibility: "INTERNAL" });
      await createMessage(a, claimA, "AGENT", actor, { body: "Bitte Beleg senden", visibility: "CUSTOMER" });
      const visible = await listCustomerVisibleMessages(a, claimA);
      expect(visible.map((m) => m.body)).toEqual(["Bitte Beleg senden"]);
      expect(await listCustomerVisibleMessages(b, claimA)).toEqual([]);
    });
  });

  describe("rules", () => {
    const definition = { condition: { field: "amountCents" as const, op: "gt" as const, value: 500_000 }, actions: [{ type: "SET_PRIORITY" as const, value: "HIGH" as const }] };

    it("stores only valid rules and versions every change", async () => {
      await expect(createRule(a, actor, "Kaputt", { condition: { field: "evil", op: "eval", value: "x" }, actions: [] } as never)).rejects.toThrow();
      const rule = await createRule(a, actor, "Hohe Summe", definition);
      const updated = await updateRule(a, actor, rule.id, definition, false);
      expect(updated).toMatchObject({ version: 2, enabled: false });
      expect(await prisma.auditLog.count({ where: { tenantId: a, action: { in: ["RULE_CREATED", "RULE_UPDATED"] }, targetId: rule.id } })).toBe(2);
    });

    it("keeps rules inside their tenant", async () => {
      const ruleB = await createRule(b, actor, "Regel B", definition);
      await expect(updateRule(a, actor, ruleB.id, definition, false)).rejects.toThrow();
      expect((await prisma.rule.findUniqueOrThrow({ where: { id: ruleB.id } })).enabled).toBe(true);
      expect((await listRules(a)).some((r) => r.id === ruleB.id)).toBe(false);
    });
  });
});
