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
  APPROVED: ["CLOSED"],
  REJECTED: ["CLOSED"],
  CLOSED: ["ARCHIVED"],
  ARCHIVED: [],
};

/** Statuses that require a `reason` to be supplied (spec §8). */
const REASON_REQUIRED: ClaimStatus[] = ["NEEDS_INFORMATION", "REJECTED", "ARCHIVED"];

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
  if (REASON_REQUIRED.includes(to) && !reason?.trim()) {
    throw new ClaimTransitionReasonRequiredError(to);
  }
}

export function isTerminalStatus(status: ClaimStatus): boolean {
  return ALLOWED_TRANSITIONS[status].length === 0;
}
