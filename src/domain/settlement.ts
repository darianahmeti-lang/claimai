import type { ClaimStatus } from "@prisma/client";

/**
 * Settlement figures on a claim (spec §8). Pure rules, no I/O — this is
 * only about representing the outcome of handling a claim in the system.
 * There is deliberately no payment execution here: ClaimAI records what
 * the insurer decided, it does not move money.
 *
 * All three amounts are in minor units of the claim's own `currency`;
 * there is no per-amount currency, so they cannot drift apart.
 */
export class SettlementValidationError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** A reserve is an estimate held while the claim is still being handled. */
const RESERVE_ALLOWED_IN: ClaimStatus[] = [
  "RECEIVED",
  "PROCESSING",
  "AI_REVIEW",
  "NEEDS_INFORMATION",
  "MANUAL_REVIEW",
  "APPROVED",
  "SETTLEMENT",
];

/** The agreed payout is only meaningful once the claim has been approved. */
const APPROVED_AMOUNT_ALLOWED_IN: ClaimStatus[] = ["APPROVED", "SETTLEMENT"];

const MAX_AMOUNT_CENTS = 1_000_000_000_00; // one billion in major units

function assertSaneAmount(label: string, cents: number): void {
  if (!Number.isInteger(cents)) {
    throw new SettlementValidationError("AMOUNT_NOT_INTEGER", `${label} muss in ganzen Rappen/Cents angegeben werden.`);
  }
  if (cents < 0) {
    throw new SettlementValidationError("AMOUNT_NEGATIVE", `${label} darf nicht negativ sein.`);
  }
  if (cents > MAX_AMOUNT_CENTS) {
    throw new SettlementValidationError("AMOUNT_TOO_LARGE", `${label} überschreitet den zulässigen Höchstbetrag.`);
  }
}

export function assertReserveAllowed(status: ClaimStatus, reserveCents: number): void {
  assertSaneAmount("Die Reserve", reserveCents);
  if (!RESERVE_ALLOWED_IN.includes(status)) {
    throw new SettlementValidationError(
      "RESERVE_NOT_ALLOWED_IN_STATUS",
      `In Status ${status} kann keine Reserve mehr gesetzt werden.`,
    );
  }
}

export function assertApprovedAmountAllowed(
  status: ClaimStatus,
  approvedCents: number,
  deductibleCents: number | null | undefined,
): void {
  assertSaneAmount("Der genehmigte Betrag", approvedCents);
  if (!APPROVED_AMOUNT_ALLOWED_IN.includes(status)) {
    throw new SettlementValidationError(
      "APPROVED_AMOUNT_NOT_ALLOWED_IN_STATUS",
      `Ein genehmigter Betrag kann erst ab Status APPROVED erfasst werden (aktuell ${status}).`,
    );
  }
  if (deductibleCents != null) {
    assertSaneAmount("Der Selbstbehalt", deductibleCents);
    if (deductibleCents > approvedCents) {
      throw new SettlementValidationError(
        "DEDUCTIBLE_EXCEEDS_APPROVED",
        "Der Selbstbehalt darf den genehmigten Betrag nicht übersteigen.",
      );
    }
  }
}

/**
 * A claim may only be marked paid once it is actually clear what was paid.
 * Zero is a legitimate approved amount (fully absorbed by the excess), so
 * the check is for "recorded", not for "greater than zero".
 */
export function assertPayable(status: ClaimStatus, approvedCents: number | null | undefined): void {
  if (status !== "SETTLEMENT") {
    throw new SettlementValidationError("NOT_IN_SETTLEMENT", `Nur ein Fall in Regulierung kann als bezahlt markiert werden.`);
  }
  if (approvedCents == null) {
    throw new SettlementValidationError(
      "APPROVED_AMOUNT_MISSING",
      "Vor der Zahlung muss ein genehmigter Betrag erfasst sein.",
    );
  }
}

/** What the claimant actually receives once the excess is applied. */
export function netPayableCents(approvedCents: number | null | undefined, deductibleCents: number | null | undefined): number | null {
  if (approvedCents == null) return null;
  return Math.max(0, approvedCents - (deductibleCents ?? 0));
}
