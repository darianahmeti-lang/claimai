import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { revokeApiKey } from "@/services/api-key-service";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ keyId: string }> }) {
  try {
    const { keyId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    await revokeApiKey(ctx.tenant.id, ctx.session.userId, keyId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
