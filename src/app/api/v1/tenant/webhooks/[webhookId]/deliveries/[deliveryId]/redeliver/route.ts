import { NextRequest, NextResponse } from "next/server";
import { ApiError, toApiResponse } from "@/lib/api-error";
import { featureEnabled } from "@/lib/config";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { redeliver, WebhookDisabledError } from "@/services/webhook-service";

/** Queues another attempt of a delivery — same id and body, so a receiver can still de-duplicate. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ webhookId: string; deliveryId: string }> }) {
  try {
    if (!featureEnabled("FEATURE_WEBHOOKS")) throw new ApiError(403, "FEATURE_DISABLED", "Webhooks sind nicht aktiviert.");
    const { webhookId, deliveryId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const delivery = await redeliver(ctx.tenant.id, webhookId, deliveryId);
    if (!delivery) throw new ApiError(404, "DELIVERY_NOT_FOUND", "Zustellung nicht gefunden.");
    return NextResponse.json({ deliveryId: delivery.id }, { status: 202 });
  } catch (err) {
    if (err instanceof WebhookDisabledError) return toApiResponse(new ApiError(409, "WEBHOOK_DISABLED", err.message));
    return toApiResponse(err);
  }
}
