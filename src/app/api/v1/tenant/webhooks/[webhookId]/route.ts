import { NextRequest, NextResponse } from "next/server";
import { ApiError, toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { deleteWebhook } from "@/services/webhook-service";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ webhookId: string }> }) {
  try {
    const { webhookId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    if (!(await deleteWebhook(ctx.tenant.id, ctx.session.userId, webhookId))) {
      throw new ApiError(404, "WEBHOOK_NOT_FOUND", "Webhook nicht gefunden.");
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
