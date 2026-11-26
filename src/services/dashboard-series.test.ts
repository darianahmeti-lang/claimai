import { describe, it, expect } from "vitest";
import { fillDailySeries } from "@/services/dashboard-service";

describe("fillDailySeries", () => {
  const today = new Date("2026-11-26T22:30:00Z");

  it("returns one point per day ending today, with 0 for days without claims", () => {
    const series = fillDailySeries([{ day: "2026-11-24", count: 2 }, { day: "2026-11-26", count: 3 }], today, 4);
    expect(series).toEqual([
      { day: "2026-11-23", count: 0 },
      { day: "2026-11-24", count: 2 },
      { day: "2026-11-25", count: 0 },
      { day: "2026-11-26", count: 3 },
    ]);
  });

  it("covers the whole window by default and ignores days outside it", () => {
    const series = fillDailySeries([{ day: "2026-10-01", count: 9 }], today);
    expect(series).toHaveLength(31);
    expect(series[0].day).toBe("2026-10-27");
    expect(series.at(-1)!.day).toBe("2026-11-26");
    expect(series.every((p) => p.count === 0)).toBe(true);
  });

  it("crosses month and year boundaries", () => {
    const series = fillDailySeries([], new Date("2027-01-01T00:10:00Z"), 3);
    expect(series.map((p) => p.day)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });
});
