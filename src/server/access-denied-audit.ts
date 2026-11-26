import { ForbiddenError } from "@/server/tenant-context";
import { ClaimTransitionForbiddenError } from "@/domain/claim-workflow";
import { recordAuditLog } from "@/services/audit-service";

export interface ClaimRequestContext {
  tenantId: string;
  actorUserId: string;
  claimId: string;
  ip: string;
  attemptedAction?: string;
}

/**
 * Records a refused claim request in the tenant's audit log.
 *
 * Only refusals of permission count: a role that may not take a decision,
 * or a claim that belongs to another tenant. Invalid input and business
 * rules (409, 400) are not attempts to exceed one's rights and stay out of
 * the audit log. The refusal is logged in the tenant of the person who
 * made the request, so a probe at another tenant's claim id is visible to
 * the prober's own admins and never written into the other tenant.
 */
export async function recordClaimAccessDenied(ctx: ClaimRequestContext, err: unknown): Promise<void> {
  let reason: string;
  let transition: { from: string; to: string } | undefined;

  if (err instanceof ClaimTransitionForbiddenError) {
    reason = err.message;
    transition = { from: err.from, to: err.to };
  } else if (err instanceof ForbiddenError) {
    reason = err.message;
  } else {
    return;
  }

  await recordAuditLog({
    tenantId: ctx.tenantId,
    actorUserId: ctx.actorUserId,
    action: "ACCESS_DENIED",
    targetType: "Claim",
    // From the URL, so not necessarily a real id: bounded before it is stored.
    targetId: ctx.claimId.slice(0, 64),
    ip: ctx.ip,
    result: "FAILURE",
    metadata: {
      attemptedAction: ctx.attemptedAction ?? null,
      reason,
      ...(transition ?? {}),
    },
  });
}
