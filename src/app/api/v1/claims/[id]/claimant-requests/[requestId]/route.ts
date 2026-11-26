import { NextRequest, NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { revokeClaimantRequest } from "@/services/claimant-request-service";

/** Revokes a question's answer link (e.g. sent to a wrong address). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  try {
    const { id, requestId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);
    const revoked = await revokeClaimantRequest(ctx.tenant.id, id, requestId, ctx.session.userId);
    if (!revoked) throw new ApiError(404, "NOT_FOUND", "Rückfrage nicht gefunden oder bereits widerrufen.");
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
