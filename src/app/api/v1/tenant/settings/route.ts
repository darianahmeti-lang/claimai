import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { updateTenantSettingsSchema, updateTenantSettings } from "@/services/tenant-service";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    return NextResponse.json({ tenant: ctx.tenant });
  } catch (err) {
    return toApiResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, updateTenantSettingsSchema);
    const tenant = await updateTenantSettings(ctx.tenant.id, ctx.session.userId, input);
    return NextResponse.json({ tenant });
  } catch (err) {
    return toApiResponse(err);
  }
}
