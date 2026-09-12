import { describe, it, expect } from "vitest";
import { checkPolicyCoverage } from "@/domain/policy-coverage";

const d = (iso: string) => new Date(iso);
const policy = (over: Partial<{ validFrom: Date | null; validUntil: Date | null; status: "ACTIVE" | "LAPSED" | "CANCELLED" }> = {}) => ({
  validFrom: over.validFrom ?? null,
  validUntil: over.validUntil ?? null,
  status: over.status ?? ("ACTIVE" as const),
});

describe("policy coverage check", () => {
  it("reports an incident inside the period as covered", () => {
    const result = checkPolicyCoverage(
      policy({ validFrom: d("2026-01-01T00:00:00Z"), validUntil: d("2026-12-31T00:00:00Z") }),
      d("2026-06-15T10:00:00Z"),
    );
    expect(result.verdict).toBe("COVERED");
    expect(result.warning).toBe(false);
  });

  it("warns when the incident predates the start of cover", () => {
    const result = checkPolicyCoverage(
      policy({ validFrom: d("2026-03-01T00:00:00Z") }),
      d("2026-02-28T10:00:00Z"),
    );
    expect(result.verdict).toBe("BEFORE_START");
    expect(result.warning).toBe(true);
    expect(result.message).toBeTruthy();
  });

  it("warns when the incident follows the end of cover", () => {
    const result = checkPolicyCoverage(
      policy({ validUntil: d("2026-03-31T00:00:00Z") }),
      d("2026-04-01T10:00:00Z"),
    );
    expect(result.verdict).toBe("AFTER_END");
    expect(result.warning).toBe(true);
  });

  it("treats the first and last day of cover as inside the period", () => {
    const p = policy({ validFrom: d("2026-01-01T00:00:00Z"), validUntil: d("2026-12-31T00:00:00Z") });
    // Late in the day on the boundary dates must still count as covered —
    // comparing instants rather than calendar days would reject these.
    expect(checkPolicyCoverage(p, d("2026-01-01T23:59:00Z")).verdict).toBe("COVERED");
    expect(checkPolicyCoverage(p, d("2026-12-31T23:59:00Z")).verdict).toBe("COVERED");
  });

  it("makes no claim either way when no period is recorded", () => {
    const result = checkPolicyCoverage(policy(), d("2026-06-15T10:00:00Z"));
    expect(result.verdict).toBe("UNKNOWN");
    expect(result.warning).toBe(false);
    expect(result.message).toBeNull();
  });

  it("makes no claim either way when there is no policy at all", () => {
    expect(checkPolicyCoverage(null, d("2026-06-15T10:00:00Z")).verdict).toBe("UNKNOWN");
    expect(checkPolicyCoverage(undefined, d("2026-06-15T10:00:00Z")).warning).toBe(false);
  });

  it("warns for a lapsed or cancelled policy regardless of the dates", () => {
    const inPeriod = { validFrom: d("2026-01-01T00:00:00Z"), validUntil: d("2026-12-31T00:00:00Z") };
    expect(checkPolicyCoverage(policy({ ...inPeriod, status: "LAPSED" }), d("2026-06-15T00:00:00Z")).verdict).toBe(
      "POLICY_NOT_ACTIVE",
    );
    expect(checkPolicyCoverage(policy({ ...inPeriod, status: "CANCELLED" }), d("2026-06-15T00:00:00Z")).warning).toBe(true);
  });

  it("handles an open-ended policy with only a start date", () => {
    const p = policy({ validFrom: d("2026-01-01T00:00:00Z") });
    expect(checkPolicyCoverage(p, d("2030-01-01T00:00:00Z")).verdict).toBe("COVERED");
    expect(checkPolicyCoverage(p, d("2025-12-31T00:00:00Z")).verdict).toBe("BEFORE_START");
  });
});
