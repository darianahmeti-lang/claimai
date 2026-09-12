import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ClaimStatus } from "@prisma/client";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import { isReopenTransition } from "@/domain/claim-workflow";
import {
  getClaimForTenant,
  transitionClaimStatus,
  assignClaim,
  reopenClaim,
  setClaimReserve,
  setClaimApprovedAmount,
  markClaimPaid,
} from "@/services/claim-service";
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
  action: z.enum(["TRANSITION_STATUS", "ASSIGN", "REOPEN", "SET_RESERVE", "SET_APPROVED_AMOUNT", "MARK_PAID"]),
  reserveAmountCents: z.number().int().optional(),
  approvedAmountCents: z.number().int().optional(),
  deductibleCents: z.number().int().nullable().optional(),
  // Validated against the enum rather than accepted as any string: an
  // unknown status used to reach the state machine and fail there with a
  // generic error instead of a clean 400.
  toStatus: z.nativeEnum(ClaimStatus).optional(),
  reason: z.string().optional(),
  assigneeUserId: z.string().uuid().nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const input = await parseJsonBody(req, patchSchema);

    if (input.action === "REOPEN") {
      // Role and reason are enforced inside the service, so any other
      // caller is held to the same rules.
      const claim = await reopenClaim(
        ctx.tenant.id,
        id,
        { userId: ctx.session.userId, role: ctx.membership.role },
        input.reason ?? "",
      );
      return NextResponse.json({ claim });
    }

    const actor = { userId: ctx.session.userId, role: ctx.membership.role };

    if (input.action === "SET_RESERVE") {
      if (input.reserveAmountCents == null) throw new ApiError(400, "RESERVE_REQUIRED", "reserveAmountCents ist erforderlich.");
      const claim = await setClaimReserve(ctx.tenant.id, id, actor, input.reserveAmountCents);
      return NextResponse.json({ claim });
    }

    if (input.action === "SET_APPROVED_AMOUNT") {
      if (input.approvedAmountCents == null) {
        throw new ApiError(400, "APPROVED_AMOUNT_REQUIRED", "approvedAmountCents ist erforderlich.");
      }
      const claim = await setClaimApprovedAmount(ctx.tenant.id, id, actor, {
        approvedAmountCents: input.approvedAmountCents,
        deductibleCents: input.deductibleCents,
      });
      return NextResponse.json({ claim });
    }

    if (input.action === "MARK_PAID") {
      const claim = await markClaimPaid(ctx.tenant.id, id, actor);
      return NextResponse.json({ claim });
    }

    if (input.action === "TRANSITION_STATUS") {
      if (!input.toStatus) throw new ApiError(400, "TO_STATUS_REQUIRED", "toStatus ist erforderlich.");
      if (isReopenTransition((await getClaimForTenant(ctx.tenant.id, id)).status, input.toStatus)) {
        throw new ApiError(400, "USE_REOPEN_ACTION", "Bitte die Aktion REOPEN verwenden, um einen geschlossenen Fall wiederzueröffnen.");
      }
      const claim = await transitionClaimStatus(ctx.tenant.id, id, input.toStatus, {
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
