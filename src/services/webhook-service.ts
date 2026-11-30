import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { featureEnabled } from "@/lib/config";
import { logger } from "@/lib/logger";
import { recordAuditLog } from "@/services/audit-service";
import { assertWebhookUrlAllowed } from "@/services/webhook-transport";
import { webhookDeliverQueue } from "@/jobs/queue";
import { WEBHOOK_EVENTS, WEBHOOK_TEST_EVENT, type WebhookEvent } from "@/lib/webhook-events";

export { WEBHOOK_EVENTS, type WebhookEvent };

/**
 * Eight attempts with exponential backoff from 30 s: the last one runs about
 * an hour after the first, which rides out a receiver's deploy or a short
 * outage. After that the delivery stays FAILED and can be resent by hand.
 */
const DELIVERY_JOB_OPTIONS = { attempts: 8, backoff: { type: "exponential" as const, delay: 30_000 } };

/** What may leave the server about a webhook: never its signing secret. */
const PUBLIC_WEBHOOK_FIELDS = { id: true, url: true, events: true, enabled: true, createdAt: true } as const;

/**
 * The signing secret is returned once, here, separately from the webhook
 * (shown to the admin like an API key); every other read leaves it out.
 */
export async function createWebhook(tenantId: string, actorUserId: string, url: string, events: WebhookEvent[]) {
  await assertWebhookUrlAllowed(url);
  const secret = crypto.randomBytes(32).toString("base64url");
  const webhook = await prisma.webhook.create({ data: { tenantId, url, secret, events }, select: PUBLIC_WEBHOOK_FIELDS });
  await recordAuditLog({ tenantId, actorUserId, action: "WEBHOOK_CREATED", targetType: "Webhook", targetId: webhook.id, metadata: { url, events } });
  return { webhook, secret };
}

export async function deleteWebhook(tenantId: string, actorUserId: string, webhookId: string) {
  const deleted = await prisma.webhook.deleteMany({ where: { id: webhookId, tenantId } });
  // Only a webhook of this tenant was removed, or nothing was: no audit
  // entry claims a deletion that did not happen.
  if (deleted.count > 0) {
    await recordAuditLog({ tenantId, actorUserId, action: "WEBHOOK_DELETED", targetType: "Webhook", targetId: webhookId });
  }
  return deleted.count > 0;
}

async function enqueue(webhookId: string, event: string, payload: Record<string, unknown>) {
  const delivery = await prisma.webhookDelivery.create({ data: { webhookId, event, payload: payload as never } });
  await webhookDeliverQueue.add("deliver", { webhookDeliveryId: delivery.id }, DELIVERY_JOB_OPTIONS);
  return delivery;
}

/** Fans an event out to every enabled webhook of the tenant subscribed to it. */
export async function dispatchWebhookEvent(tenantId: string, event: WebhookEvent, payload: Record<string, unknown>) {
  const webhooks = await prisma.webhook.findMany({ where: { tenantId, enabled: true, events: { has: event } } });
  for (const webhook of webhooks) await enqueue(webhook.id, event, payload);
  return webhooks.length;
}

export interface ClaimRef {
  id: string;
  claimNumber: string;
  status: string;
}

/**
 * What a claim event carries: the claim's id, number and status, plus what
 * changed. Deliberately no personal data — no names, addresses,
 * descriptions or documents. A receiver that needs them fetches the claim
 * through the API with its own key, so access stays authorised and logged.
 */
export function claimEventData(claim: ClaimRef, extra: Record<string, unknown> = {}) {
  return { claim: { id: claim.id, number: claim.claimNumber, status: claim.status }, ...extra };
}

/**
 * Called by the claim lifecycle after the change is committed. Never throws:
 * a webhook that cannot be queued must not undo or fail the claim change
 * that triggered it.
 */
export async function emitClaimEvent(tenantId: string, event: WebhookEvent, claim: ClaimRef, extra: Record<string, unknown> = {}) {
  if (!featureEnabled("FEATURE_WEBHOOKS")) return;
  try {
    await dispatchWebhookEvent(tenantId, event, claimEventData(claim, extra));
  } catch (err) {
    logger.error("webhook.dispatch failed", { tenantId, event, claimId: claim.id, errorMessage: String(err).slice(0, 300) });
  }
}

export async function listWebhooks(tenantId: string) {
  return prisma.webhook.findMany({ where: { tenantId }, select: PUBLIC_WEBHOOK_FIELDS, orderBy: { createdAt: "asc" } });
}

async function webhookOfTenant(tenantId: string, webhookId: string) {
  return prisma.webhook.findFirst({ where: { id: webhookId, tenantId } });
}

/** The latest deliveries of one of the tenant's webhooks; null if it is not theirs. */
export async function listDeliveries(tenantId: string, webhookId: string, take = 25) {
  if (!(await webhookOfTenant(tenantId, webhookId))) return null;
  return prisma.webhookDelivery.findMany({
    where: { webhookId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      event: true,
      status: true,
      attempts: true,
      responseStatus: true,
      lastError: true,
      lastAttemptAt: true,
      deliveredAt: true,
      createdAt: true,
    },
  });
}

/** A disabled webhook receives nothing; sending to it by hand is refused rather than queued and dropped. */
export class WebhookDisabledError extends Error {
  constructor() {
    super("Der Webhook ist deaktiviert.");
  }
}

/** Sends a `webhook.test` event to this webhook only, whatever it subscribes to. */
export async function sendTestDelivery(tenantId: string, webhookId: string) {
  const webhook = await webhookOfTenant(tenantId, webhookId);
  if (!webhook) return null;
  if (!webhook.enabled) throw new WebhookDisabledError();
  return enqueue(webhook.id, WEBHOOK_TEST_EVENT, { message: "Test-Ereignis von ClaimAI. Es betrifft keinen Fall." });
}

/** Queues another attempt of a delivery, with the same id and body. */
export async function redeliver(tenantId: string, webhookId: string, deliveryId: string) {
  const delivery = await prisma.webhookDelivery.findFirst({ where: { id: deliveryId, webhookId, webhook: { tenantId } }, include: { webhook: { select: { enabled: true } } } });
  if (!delivery) return null;
  if (!delivery.webhook.enabled) throw new WebhookDisabledError();
  await prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { status: "PENDING" } });
  await webhookDeliverQueue.add("deliver", { webhookDeliveryId: delivery.id }, DELIVERY_JOB_OPTIONS);
  return delivery;
}
