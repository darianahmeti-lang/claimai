import { NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { getDashboardKpis } from "@/services/dashboard-service";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    // Portfolio-wide figures (volumes, throughput, type mix) are staff
    // reporting data — never exposed to a policyholder portal login.
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT", "AUDITOR", "VIEWER"]);
    const data = await getDashboardKpis(ctx.tenant.id, ctx.session.userId);
    return NextResponse.json(data);
  } catch (err) {
    return toApiResponse(err);
  }
}
