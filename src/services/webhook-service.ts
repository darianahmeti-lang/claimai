import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";
import { assertSafeOutboundUrl } from "@/security/ssrf-guard";
import { webhookDeliverQueue } from "@/jobs/queue";

export const WEBHOOK_EVENTS = ["claim.created", "claim.updated", "claim.status_changed", "claim.ai_completed", "claim.closed"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export async function createWebhook(tenantId: string, actorUserId: string, url: string, events: WebhookEvent[]) {
  await assertSafeOutboundUrl(url);
  const secret = crypto.randomBytes(32).toString("base64url");
  const webhook = await prisma.webhook.create({ data: { tenantId, url, secret, events } });
  await recordAuditLog({ tenantId, actorUserId, action: "WEBHOOK_CREATED", targetType: "Webhook", targetId: webhook.id, metadata: { url, events } });
  return { webhook, secret };
}

export async function deleteWebhook(tenantId: string, actorUserId: string, webhookId: string) {
  await prisma.webhook.deleteMany({ where: { id: webhookId, tenantId } });
  await recordAuditLog({ tenantId, actorUserId, action: "WEBHOOK_DELETED", targetType: "Webhook", targetId: webhookId });
}

/** Fans an event out to every enabled, subscribed tenant webhook. */
export async function dispatchWebhookEvent(tenantId: string, event: WebhookEvent, payload: Record<string, unknown>) {
  const webhooks = await prisma.webhook.findMany({ where: { tenantId, enabled: true, events: { has: event } } });
  for (const webhook of webhooks) {
    const delivery = await prisma.webhookDelivery.create({ data: { webhookId: webhook.id, event, payload: payload as never } });
    await webhookDeliverQueue.add("deliver", { webhookDeliveryId: delivery.id });
  }
}

export async function listWebhooks(tenantId: string) {
  return prisma.webhook.findMany({ where: { tenantId }, select: { id: true, url: true, events: true, enabled: true, createdAt: true } });
}
