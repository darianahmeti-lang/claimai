import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { changeUserRole, RoleChangeRefusedError } from "@/services/tenant-service";

const schema = z.object({ role: z.enum(["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT", "AUDITOR", "VIEWER"]) });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, schema);
    const membership = await changeUserRole(ctx.tenant.id, ctx.session.userId, userId, input.role);
    return NextResponse.json({ membership });
  } catch (err) {
    if (err instanceof RoleChangeRefusedError) return toApiResponse(new ApiError(409, err.code, err.message));
    return toApiResponse(err);
  }
}
