import { NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext } from "@/server/tenant-context";
import { getDashboardKpis } from "@/services/dashboard-service";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    const data = await getDashboardKpis(ctx.tenant.id);
    return NextResponse.json(data);
  } catch (err) {
    return toApiResponse(err);
  }
}
