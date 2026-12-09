import { describe, it, expect } from "vitest";
import { assessVatRate, SWISS_VAT_PERIODS, vatPeriodOn } from "@/domain/invoice/vat";

describe("Swiss VAT rates", () => {
  it("knows the rates in force since 1.1.2024 (ESTV)", () => {
    expect(vatPeriodOn("2026-05-01")?.rates).toEqual({ STANDARD: 810, REDUCED: 260, ACCOMMODATION: 380 });
    expect(vatPeriodOn("2023-12-31")?.rates.STANDARD).toBe(770);
    expect(vatPeriodOn("2015-06-01")?.rates.STANDARD).toBe(800);
    expect(vatPeriodOn("2010-12-31")).toBeNull();
  });

  it("keeps periods ordered newest first, so lookups pick the right one", () => {
    const dates = SWISS_VAT_PERIODS.map((p) => p.validFrom);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("assesses a rate against the document date", () => {
    expect(assessVatRate(810, "2026-03-01")).toMatchObject({ status: "VALID", kind: "STANDARD" });
    expect(assessVatRate(260, "2026-03-01")).toMatchObject({ status: "VALID", kind: "REDUCED" });
    expect(assessVatRate(0, "2026-03-01")).toMatchObject({ status: "VALID", kind: "ZERO" });
    expect(assessVatRate(770, "2026-03-01")).toMatchObject({ status: "PREVIOUS_PERIOD", kind: "STANDARD" });
    expect(assessVatRate(770, "2023-06-01")).toMatchObject({ status: "VALID", kind: "STANDARD" });
    expect(assessVatRate(810, "2023-06-01")).toMatchObject({ status: "UNKNOWN_RATE" });
    expect(assessVatRate(1900, "2026-03-01")).toMatchObject({ status: "UNKNOWN_RATE" }); // German VAT
    expect(assessVatRate(770, null)).toMatchObject({ status: "VALID" });
  });
});
