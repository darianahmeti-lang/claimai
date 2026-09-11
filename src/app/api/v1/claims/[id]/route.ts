import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import { getClaimForTenant, transitionClaimStatus, assignClaim } from "@/services/claim-service";
import { recordAuditLog } from "@/services/audit-service";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    await recordAuditLog({ tenantId: ctx.tenant.id, actorUserId: ctx.session.userId, action: "CLAIM_VIEWED", targetType: "Claim", targetId: claim.id });

    // Customers never see internal notes.
    if (ctx.membership.role === "CUSTOMER") {
      claim.messages = claim.messages.filter((m) => m.visibility === "CUSTOMER");
    }

    return NextResponse.json({ claim });
  } catch (err) {
    return toApiResponse(err);
  }
}

const patchSchema = z.object({
  action: z.enum(["TRANSITION_STATUS", "ASSIGN"]),
  toStatus: z.string().optional(),
  reason: z.string().optional(),
  assigneeUserId: z.string().uuid().nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const input = await parseJsonBody(req, patchSchema);

    if (input.action === "TRANSITION_STATUS") {
      if (!input.toStatus) throw new Error("toStatus is required.");
      const claim = await transitionClaimStatus(ctx.tenant.id, id, input.toStatus as never, {
        reason: input.reason,
        actorUserId: ctx.session.userId,
      });
      return NextResponse.json({ claim });
    }

    if (input.action === "ASSIGN") {
      const claim = await assignClaim(ctx.tenant.id, id, input.assigneeUserId ?? null, ctx.session.userId);
      return NextResponse.json({ claim });
    }

    return NextResponse.json({ error: { code: "UNKNOWN_ACTION", message: "Unknown action." } }, { status: 400 });
  } catch (err) {
    return toApiResponse(err);
  }
}
