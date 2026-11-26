import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { setMemberActive, RoleChangeRefusedError } from "@/services/tenant-service";

const schema = z.object({ active: z.boolean() });

/** Deactivate (offboarding) or reactivate a team member. Admins only. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, schema);
    const membership = await setMemberActive(ctx.tenant.id, ctx.session.userId, userId, input.active);
    return NextResponse.json({ membership: { id: membership.id, status: membership.status, role: membership.role } });
  } catch (err) {
    if (err instanceof RoleChangeRefusedError) return toApiResponse(new ApiError(409, err.code, err.message));
    return toApiResponse(err);
  }
}
