import type { ClaimStatus } from "@prisma/client";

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
  constructor(from: ClaimStatus, to: ClaimStatus) {
    super(`Cannot transition claim from ${from} to ${to}.`);
  }
}

export class ClaimTransitionReasonRequiredError extends Error {
  constructor(to: ClaimStatus) {
    super(`A reason is required to transition a claim to ${to}.`);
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
