import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listTenantMembers, inviteUserToTenant } from "@/services/tenant-service";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "AUDITOR"]);
    const members = await listTenantMembers(ctx.tenant.id);
    return NextResponse.json({ members });
  } catch (err) {
    return toApiResponse(err);
  }
}

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT", "AUDITOR", "VIEWER"]),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, inviteSchema);
    const membership = await inviteUserToTenant(ctx.tenant.id, ctx.session.userId, input.email, input.role);
    return NextResponse.json({ membership }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
