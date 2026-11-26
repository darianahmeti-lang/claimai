import { NextRequest, NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { revokeApiKey } from "@/services/api-key-service";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ keyId: string }> }) {
  try {
    const { keyId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    // A key of another tenant, an unknown id and an already revoked key all
    // answer the same way and change nothing.
    if (!(await revokeApiKey(ctx.tenant.id, ctx.session.userId, keyId))) {
      throw new ApiError(404, "API_KEY_NOT_FOUND", "API-Key nicht gefunden oder bereits widerrufen.");
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
