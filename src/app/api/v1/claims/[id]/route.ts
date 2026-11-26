import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ClaimStatus } from "@prisma/client";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import {
  getClaimForTenant,
  customerClaimView,
  changeClaimStatus,
  assignClaim,
  reopenClaim,
  setClaimReserve,
  setClaimApprovedAmount,
  markClaimPaid,
} from "@/services/claim-service";
import { recordAuditLog } from "@/services/audit-service";
import { recordClaimAccessDenied, type ClaimRequestContext } from "@/server/access-denied-audit";
import { clientIpFromHeaders } from "@/security/rate-limit";
import { apiKeyContext } from "@/server/api-key-auth";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    // Read access for the tenant's own systems, e.g. after a webhook named
    // this claim. A claim of another tenant is refused like any other.
    const api = await apiKeyContext(req);
    if (api) {
      const claim = await getClaimForTenant(api.tenant.id, id);
      await recordAuditLog({
        tenantId: api.tenant.id,
        action: "CLAIM_VIEWED",
        targetType: "Claim",
        targetId: claim.id,
        metadata: { via: "api-key", apiKeyId: api.apiKey.id, apiKeyName: api.apiKey.name },
      });
      return NextResponse.json({ claim });
    }

    const ctx = await requireTenantContext();
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    await recordAuditLog({ tenantId: ctx.tenant.id, actorUserId: ctx.session.userId, action: "CLAIM_VIEWED", targetType: "Claim", targetId: claim.id });

    // Customers get an allow-listed view: no internal notes, AI analyses,
    // reserves or staff details.
    if (ctx.membership.role === "CUSTOMER") {
      return NextResponse.json({ claim: customerClaimView(claim) });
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
  reason: z.string().max(2000).optional(),
  assigneeUserId: z.string().uuid().nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Set once the caller is known, so a refusal from here on can be written
  // to the audit log with who tried what on which claim.
  let attempt: ClaimRequestContext | null = null;
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    attempt = { tenantId: ctx.tenant.id, actorUserId: ctx.session.userId, claimId: id, ip: clientIpFromHeaders(req.headers) };
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const input = await parseJsonBody(req, patchSchema);
    attempt.attemptedAction = input.action;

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
      // The role allowed into this route is not enough on its own: which
      // status a role may set is decided per transition in the service
      // (approving, rejecting, settling, paying, closing and archiving are
      // management decisions), and PAID or a reopen are sent to their own
      // actions so their extra checks cannot be skipped.
      const claim = await changeClaimStatus(ctx.tenant.id, id, input.toStatus, actor, input.reason);
      return NextResponse.json({ claim });
    }

    if (input.action === "ASSIGN") {
      const claim = await assignClaim(ctx.tenant.id, id, input.assigneeUserId ?? null, ctx.session.userId);
      return NextResponse.json({ claim });
    }

    throw new ApiError(400, "UNKNOWN_ACTION", "Unbekannte Aktion.");
  } catch (err) {
    if (attempt) await recordClaimAccessDenied(attempt, err);
    return toApiResponse(err);
  }
}
