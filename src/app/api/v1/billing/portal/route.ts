import { NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { createBillingPortalSession } from "@/services/billing-service";
import { config } from "@/lib/config";

export async function POST() {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const url = await createBillingPortalSession(ctx.tenant.id, `${config.APP_URL}/app/settings/billing`);
    return NextResponse.json({ url });
  } catch (err) {
    return toApiResponse(err);
  }
}
