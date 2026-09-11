import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { assertSafeOutboundUrl } from "@/security/ssrf-guard";
import type { WebhookDeliverJob } from "@/jobs/queue";

/**
 * Signed webhook delivery (spec §41). Payload is HMAC-SHA256 signed with
 * the webhook's per-tenant secret; the header includes a timestamp so
 * receivers can reject stale/replayed deliveries.
 */
export async function handleWebhookDeliver(data: WebhookDeliverJob): Promise<void> {
  const delivery = await prisma.webhookDelivery.findUnique({ where: { id: data.webhookDeliveryId }, include: { webhook: true } });
  if (!delivery || !delivery.webhook.enabled) return;

  try {
    const url = await assertSafeOutboundUrl(delivery.webhook.url);
    const timestamp = Date.now().toString();
    const body = JSON.stringify({ event: delivery.event, data: delivery.payload, timestamp });
    const signature = crypto.createHmac("sha256", delivery.webhook.secret).update(`${timestamp}.${body}`).digest("hex");

    const res = await fetch(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ClaimAI-Signature": `t=${timestamp},v1=${signature}`,
        "X-ClaimAI-Event": delivery.event,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });

    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: res.ok ? "DELIVERED" : "FAILED",
        attempts: { increment: 1 },
        lastAttemptAt: new Date(),
      },
    });

    if (!res.ok) throw new Error(`Webhook endpoint responded with status ${res.status}`);
  } catch (err) {
    logger.error("webhook.deliver failed", { webhookDeliveryId: delivery.id, error: String(err) });
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: { status: "FAILED", attempts: { increment: 1 }, lastAttemptAt: new Date() },
    });
    throw err; // BullMQ retries with backoff
  }
}
