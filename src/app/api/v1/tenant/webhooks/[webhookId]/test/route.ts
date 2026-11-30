import { NextRequest, NextResponse } from "next/server";
import { ApiError, toApiResponse } from "@/lib/api-error";
import { featureEnabled } from "@/lib/config";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { sendTestDelivery, WebhookDisabledError } from "@/services/webhook-service";

/** Sends a `webhook.test` event to this webhook, so an integration can be checked without touching a claim. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ webhookId: string }> }) {
  try {
    if (!featureEnabled("FEATURE_WEBHOOKS")) throw new ApiError(403, "FEATURE_DISABLED", "Webhooks sind nicht aktiviert.");
    const { webhookId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const delivery = await sendTestDelivery(ctx.tenant.id, webhookId);
    if (!delivery) throw new ApiError(404, "WEBHOOK_NOT_FOUND", "Webhook nicht gefunden.");
    return NextResponse.json({ deliveryId: delivery.id }, { status: 202 });
  } catch (err) {
    if (err instanceof WebhookDisabledError) return toApiResponse(new ApiError(409, "WEBHOOK_DISABLED", err.message));
    return toApiResponse(err);
  }
}
