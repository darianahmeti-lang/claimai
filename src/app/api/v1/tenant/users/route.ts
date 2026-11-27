import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listTenantMembers, inviteUserToTenant, AlreadyMemberError } from "@/services/tenant-service";
import { isReservedEmail } from "@/lib/privacy";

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
  // Addresses of anonymised records are reserved (src/lib/privacy.ts).
  email: z.string().email().refine((e) => !isReservedEmail(e), "Diese E-Mail-Adresse kann nicht verwendet werden."),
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
    if (err instanceof AlreadyMemberError) {
      return NextResponse.json({ error: { code: err.code, message: err.message } }, { status: 409 });
    }
    return toApiResponse(err);
  }
}
