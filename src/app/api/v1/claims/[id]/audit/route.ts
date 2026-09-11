import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listAuditLogs } from "@/services/audit-service";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT", "AUDITOR", "VIEWER"]);

    const { searchParams } = new URL(req.url);
    const result = await listAuditLogs({
      tenantId: ctx.tenant.id,
      claimId: id,
      page: Number(searchParams.get("page")) || undefined,
      pageSize: Number(searchParams.get("pageSize")) || undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    return toApiResponse(err);
  }
}
