import type { Policy } from "@prisma/client";

/**
 * Checks an incident date against a policy's coverage period (spec §7).
 *
 * Deliberately advisory: the result never blocks a claim from being
 * recorded. Two reasons. Policies are created today from a number typed
 * into the claim form, so for most records nothing is known about the
 * coverage period and refusing those would turn missing data into rejected
 * claims. And in insurance practice a coverage dispute is an *outcome* of
 * handling a claim — recorded as a REJECTED decision with a reason — not a
 * barrier at intake. The claims team sees the warning and decides.
 *
 * Never surface this to an anonymous submitter: telling the public whether
 * a policy number is valid turns the intake form into an oracle for
 * guessing policy numbers.
 */
export type CoverageVerdict = "COVERED" | "UNKNOWN" | "BEFORE_START" | "AFTER_END" | "POLICY_NOT_ACTIVE";

export interface CoverageCheck {
  verdict: CoverageVerdict;
  /** True only when something positively contradicts coverage. */
  warning: boolean;
  message: string | null;
}

type CoverageRelevantPolicy = Pick<Policy, "validFrom" | "validUntil" | "status">;

function atStartOfDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function checkPolicyCoverage(
  policy: CoverageRelevantPolicy | null | undefined,
  incidentDate: Date,
): CoverageCheck {
  if (!policy) {
    return { verdict: "UNKNOWN", warning: false, message: null };
  }

  if (policy.status !== "ACTIVE") {
    return {
      verdict: "POLICY_NOT_ACTIVE",
      warning: true,
      message: `Die Police ist als ${policy.status === "LAPSED" ? "erloschen" : "storniert"} erfasst.`,
    };
  }

  // Compared by calendar day, not by instant: a claim reported for the
  // first or last day of cover is inside the period regardless of the time
  // of day the incident is recorded with.
  const incident = atStartOfDay(incidentDate);

  if (policy.validFrom && incident < atStartOfDay(policy.validFrom)) {
    return {
      verdict: "BEFORE_START",
      warning: true,
      message: "Das Schadendatum liegt vor Beginn der Deckung.",
    };
  }

  if (policy.validUntil && incident > atStartOfDay(policy.validUntil)) {
    return {
      verdict: "AFTER_END",
      warning: true,
      message: "Das Schadendatum liegt nach Ende der Deckung.",
    };
  }

  // With no period recorded there is nothing to check against — say so
  // rather than implying the claim was verified as covered.
  if (!policy.validFrom && !policy.validUntil) {
    return { verdict: "UNKNOWN", warning: false, message: null };
  }

  return { verdict: "COVERED", warning: false, message: null };
}
