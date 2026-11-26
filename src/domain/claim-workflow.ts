import type { ClaimStatus, Role } from "@prisma/client";

/**
 * Claim status state machine (spec §8, §47). Every transition is validated
 * here — server-side only — before it is ever persisted. This is pure
 * domain logic with no I/O so it is trivially unit-testable.
 */
export const CLAIM_STATUSES: ClaimStatus[] = [
  "DRAFT",
  "SUBMITTED",
  "RECEIVED",
  "PROCESSING",
  "AI_REVIEW",
  "NEEDS_INFORMATION",
  "MANUAL_REVIEW",
  "APPROVED",
  "SETTLEMENT",
  "PAID",
  "REJECTED",
  "CLOSED",
  "ARCHIVED",
];

const ALLOWED_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  DRAFT: ["SUBMITTED"],
  SUBMITTED: ["RECEIVED"],
  RECEIVED: ["PROCESSING", "NEEDS_INFORMATION"],
  PROCESSING: ["AI_REVIEW", "MANUAL_REVIEW", "NEEDS_INFORMATION"],
  AI_REVIEW: ["MANUAL_REVIEW", "NEEDS_INFORMATION"],
  NEEDS_INFORMATION: ["PROCESSING", "MANUAL_REVIEW"],
  MANUAL_REVIEW: ["APPROVED", "REJECTED", "NEEDS_INFORMATION"],
  // APPROVED -> CLOSED stays: an approved claim with nothing to pay out
  // (fully absorbed by the excess, or a liability accepted without a
  // payment) is closed directly rather than forced through settlement.
  APPROVED: ["SETTLEMENT", "CLOSED"],
  SETTLEMENT: ["PAID", "CLOSED"],
  PAID: ["CLOSED"],
  REJECTED: ["CLOSED"],
  // Reopening: a settled claim goes back into human review when new
  // evidence, a complaint or a recovery action turns up. ARCHIVED stays
  // terminal — that is the retention end state, not "finished handling".
  CLOSED: ["ARCHIVED", "MANUAL_REVIEW"],
  ARCHIVED: [],
};

/** Statuses that require a `reason` to be supplied (spec §8). */
const REASON_REQUIRED: ClaimStatus[] = ["NEEDS_INFORMATION", "REJECTED", "ARCHIVED"];

/**
 * Transitions that need a reason because of where they come *from*, not
 * where they go. Reopening lands on MANUAL_REVIEW, which is also reached
 * automatically during normal processing — so the obligation has to hang
 * on the pair, otherwise every routine hand-off to a human would demand
 * a justification too.
 */
const REASON_REQUIRED_TRANSITIONS: ReadonlyArray<readonly [ClaimStatus, ClaimStatus]> = [["CLOSED", "MANUAL_REVIEW"]];

/** True for the one transition that puts a closed claim back into handling. */
export function isReopenTransition(from: ClaimStatus, to: ClaimStatus): boolean {
  return from === "CLOSED" && to === "MANUAL_REVIEW";
}

export class InvalidClaimTransitionError extends Error {
  constructor(
    public readonly from: ClaimStatus,
    public readonly to: ClaimStatus,
  ) {
    super(`Cannot transition claim from ${from} to ${to}.`);
  }
}

export class ClaimTransitionReasonRequiredError extends Error {
  constructor(public readonly to: ClaimStatus) {
    super(`A reason is required to transition a claim to ${to}.`);
  }
}

// --- Who may change a claim's status ----------------------------------------

/**
 * Roles that decide a claim and carry the decision out. The same people the
 * claim service already lets commit the insurer to a payout
 * (APPROVED_AMOUNT_ROLES) or reopen a settled claim (REOPEN_ROLES).
 */
export const DECISION_ROLES: readonly Role[] = ["TENANT_ADMIN", "MANAGER"];

/** Roles that work a claim up to the point of a decision. */
export const HANDLING_ROLES: readonly Role[] = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"];

/**
 * Statuses that record a decision on a claim or act on one: accepting or
 * declining liability, moving into and through settlement, closing and
 * archiving. Everything before them is handling work.
 */
const DECISION_STATUSES: readonly ClaimStatus[] = ["APPROVED", "REJECTED", "SETTLEMENT", "PAID", "CLOSED", "ARCHIVED"];

/**
 * Whether a transition is a decision rather than handling. Reopening counts
 * as one although it lands on MANUAL_REVIEW: it undoes a settled outcome.
 */
export function isDecisionTransition(from: ClaimStatus, to: ClaimStatus): boolean {
  return isReopenTransition(from, to) || DECISION_STATUSES.includes(to);
}

export function rolesAllowedToTransition(from: ClaimStatus, to: ClaimStatus): readonly Role[] {
  return isDecisionTransition(from, to) ? DECISION_ROLES : HANDLING_ROLES;
}

export function canRoleTransition(role: Role, from: ClaimStatus, to: ClaimStatus): boolean {
  return rolesAllowedToTransition(from, to).includes(role);
}

/**
 * Actions that own a transition. Each one checks more than the state machine
 * does — MARK_PAID requires an approved amount, REOPEN a justification and its
 * own audit entry — so a plain status change must not reach the same status
 * and skip those checks.
 */
export type DedicatedClaimAction = "REOPEN" | "MARK_PAID";

export function dedicatedActionFor(from: ClaimStatus, to: ClaimStatus): DedicatedClaimAction | null {
  if (isReopenTransition(from, to)) return "REOPEN";
  if (to === "PAID") return "MARK_PAID";
  return null;
}

/**
 * The plain status changes `role` may make from `from`: valid in the state
 * machine, permitted for the role, and not owned by a dedicated action. This
 * is what the claim screen offers; the server enforces the same rules.
 */
export function statusChangesAvailableTo(role: Role, from: ClaimStatus): ClaimStatus[] {
  return ALLOWED_TRANSITIONS[from].filter((to) => canRoleTransition(role, from, to) && !dedicatedActionFor(from, to));
}

export class ClaimTransitionForbiddenError extends Error {
  constructor(
    public readonly from: ClaimStatus,
    public readonly to: ClaimStatus,
  ) {
    super(`This role may not transition a claim from ${from} to ${to}.`);
  }
}

export class ClaimTransitionRequiresActionError extends Error {
  constructor(
    public readonly action: DedicatedClaimAction,
    public readonly from: ClaimStatus,
    public readonly to: ClaimStatus,
  ) {
    super(`Transition ${from} -> ${to} must use the ${action} action.`);
  }
}

export function canTransition(from: ClaimStatus, to: ClaimStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertValidTransition(from: ClaimStatus, to: ClaimStatus, reason?: string | null): void {
  if (!canTransition(from, to)) {
    throw new InvalidClaimTransitionError(from, to);
  }
  const pairNeedsReason = REASON_REQUIRED_TRANSITIONS.some(([f, t]) => f === from && t === to);
  if ((REASON_REQUIRED.includes(to) || pairNeedsReason) && !reason?.trim()) {
    throw new ClaimTransitionReasonRequiredError(to);
  }
}

export function isTerminalStatus(status: ClaimStatus): boolean {
  return ALLOWED_TRANSITIONS[status].length === 0;
}
