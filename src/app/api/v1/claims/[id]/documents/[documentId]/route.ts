import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { deleteDocument } from "@/services/document-service";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  try {
    const { id, documentId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);
    await deleteDocument(ctx.tenant.id, id, documentId, ctx.session.userId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
