import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import type { WebhookDeliverJob } from "@/jobs/queue";
import { assertWebhookUrlAllowed, postWebhook, signWebhookBody, WebhookUrlNotAllowedError } from "@/services/webhook-transport";

/**
 * One attempt at delivering a webhook (spec §41).
 *
 * The body is `{ id, event, createdAt, data }`, signed with HMAC-SHA256 over
 * `<timestamp>.<body>` using the webhook's secret and sent as
 * `X-ClaimAI-Signature: t=<unix seconds>,v1=<hex>`; receivers verify it and
 * reject stale timestamps (docs/WEBHOOKS.md). `X-ClaimAI-Delivery` carries
 * the delivery id, identical on every retry, so a receiver can ignore
 * duplicates.
 *
 * Each attempt is recorded exactly once: status, attempt count, HTTP status
 * and — on failure — a short reason for the delivery log. A failure throws
 * so BullMQ retries with backoff; the status reads RETRYING until the last
 * attempt, then FAILED.
 */
export async function handleWebhookDeliver(
  data: WebhookDeliverJob,
  attempt: { number: number; max: number } = { number: 1, max: 1 },
): Promise<void> {
  const delivery = await prisma.webhookDelivery.findUnique({ where: { id: data.webhookDeliveryId }, include: { webhook: true } });
  if (!delivery || delivery.status === "DELIVERED") return;
  if (!delivery.webhook.enabled) {
    // Disabled after the event was queued: nothing is sent, and the delivery
    // log says why instead of showing it as pending forever. Not retried.
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      // responseStatus stays as it was: the log keeps the last real answer.
      data: { status: "FAILED", lastError: "Der Webhook ist deaktiviert – nicht zugestellt." },
    });
    return;
  }

  const body = JSON.stringify({
    id: delivery.id,
    event: delivery.event,
    createdAt: delivery.createdAt.toISOString(),
    data: delivery.payload,
  });
  const timestamp = Math.floor(Date.now() / 1000);

  let responseStatus: number | null = null;
  let error: string | null = null;
  try {
    const url = await assertWebhookUrlAllowed(delivery.webhook.url);
    const res = await postWebhook(url, body, {
      "content-type": "application/json",
      "user-agent": "ClaimAI-Webhooks/1.0",
      "x-claimai-event": delivery.event,
      "x-claimai-delivery": delivery.id,
      "x-claimai-signature": `t=${timestamp},v1=${signWebhookBody(delivery.webhook.secret, timestamp, body)}`,
    });
    responseStatus = res.status;
    if (res.status >= 300 && res.status < 400) {
      error = `Weiterleitung (HTTP ${res.status}) – Weiterleitungen werden nicht verfolgt.`;
    } else if (res.status < 200 || res.status >= 300) {
      error = `Der Empfänger antwortete mit HTTP ${res.status}.`;
    }
  } catch (err) {
    error =
      err instanceof WebhookUrlNotAllowedError
        ? err.message
        : `Verbindung fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`;
  }

  const delivered = error === null;
  const lastAttempt = attempt.number >= attempt.max;
  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      status: delivered ? "DELIVERED" : lastAttempt ? "FAILED" : "RETRYING",
      attempts: { increment: 1 },
      lastAttemptAt: new Date(),
      responseStatus,
      lastError: error?.slice(0, 500) ?? null,
      ...(delivered ? { deliveredAt: new Date() } : {}),
    },
  });

  if (!delivered) {
    logger.warn("webhook.deliver failed", {
      webhookDeliveryId: delivery.id,
      webhookId: delivery.webhookId,
      attempt: attempt.number,
      responseStatus,
      reason: error,
    });
    throw new Error(`Webhook delivery ${delivery.id} failed: ${error}`);
  }
}
