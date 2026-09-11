import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { deleteWebhook } from "@/services/webhook-service";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ webhookId: string }> }) {
  try {
    const { webhookId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    await deleteWebhook(ctx.tenant.id, ctx.session.userId, webhookId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
