import { NextRequest, NextResponse } from "next/server";
import { ApiError, toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listDeliveries } from "@/services/webhook-service";

/** The latest deliveries of one webhook: what was sent, and how the receiver answered. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ webhookId: string }> }) {
  try {
    const { webhookId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const deliveries = await listDeliveries(ctx.tenant.id, webhookId);
    if (!deliveries) throw new ApiError(404, "WEBHOOK_NOT_FOUND", "Webhook nicht gefunden.");
    return NextResponse.json({ deliveries });
  } catch (err) {
    return toApiResponse(err);
  }
}
