import { describe, it, expect } from "vitest";
import { permuteSequence } from "@/domain/claim-number";

describe("claim numbers", () => {
  it("are unique six-digit values for distinct sequence numbers", () => {
    const seen = new Set<number>();
    for (let seq = 1; seq <= 20_000; seq++) {
      const v = permuteSequence(seq);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1_000_000);
      seen.add(v);
    }
    expect(seen.size).toBe(20_000);
  });

  it("do not reveal the order or volume of claims (no shared running number)", () => {
    const values = Array.from({ length: 200 }, (_, i) => permuteSequence(i + 1));
    const steps = values.slice(1).map((v, i) => v - values[i]);
    // Consecutive claims are far apart and in no fixed step.
    expect(new Set(steps).size).toBeGreaterThan(190);
    expect(steps.filter((d) => Math.abs(d) < 100).length).toBeLessThan(5);
    expect(values.slice(0, 3)).not.toEqual([1, 2, 3]);
  });

  it("are stable: the same sequence number always gives the same claim number", () => {
    expect(permuteSequence(42, 2026)).toBe(permuteSequence(42, 2026));
  });

  it("differ between years for the same position in the year", () => {
    const same = Array.from({ length: 50 }, (_, i) => permuteSequence(i + 1, 2026) === permuteSequence(i + 1, 2027)).filter(Boolean);
    expect(same.length).toBeLessThan(2);
  });
});
