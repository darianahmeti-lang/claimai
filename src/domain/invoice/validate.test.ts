import { describe, it, expect } from "vitest";
import { checkInvoiceArithmetic } from "@/domain/invoice/validate";
import type { InvoiceData } from "@/domain/invoice/types";

/** Sanitär invoice: 85.00 + 2.5 h × 115.00 + 5 Tage × 90.00 = 822.50; 8.1 % = 66.62; total 889.12. */
function invoice(over: Partial<InvoiceData> = {}): InvoiceData {
  return {
    documentDate: "2026-03-15",
    currency: "CHF",
    lines: [
      { description: "Ersatz Zulaufschlauch", quantity: "1", unit: "Stk", unitPriceRappen: 8500, totalRappen: 8500 },
      { description: "Arbeit Monteur", quantity: "2.5", unit: "h", unitPriceRappen: 11500, totalRappen: 28750 },
      { description: "Trocknungsgerät", quantity: "5", unit: "Tag", unitPriceRappen: 9000, totalRappen: 45000 },
    ],
    netRappen: 82250,
    vat: [{ rateBp: 810, amountRappen: 6662 }],
    grossRappen: 88912,
    ...over,
  };
}
const rules = (inv: InvoiceData) => checkInvoiceArithmetic(inv).map((f) => f.rule);

describe("invoice arithmetic", () => {
  it("finds nothing on an invoice that adds up", () => {
    expect(checkInvoiceArithmetic(invoice())).toEqual([]);
  });

  it("reports quantity × unit price that does not match the line total, with expected, actual and difference", () => {
    const inv = invoice();
    inv.lines[1] = { ...inv.lines[1], totalRappen: 30000 };
    const f = checkInvoiceArithmetic({ ...inv, netRappen: 83500 }).find((x) => x.rule === "LINE_TOTAL_MISMATCH")!;
    expect(f).toMatchObject({ severity: "MEDIUM", lineIndex: 1, expectedRappen: 28750, actualRappen: 30000, differenceRappen: 1250, confidence: "DETERMINISTIC" });
    expect(f.message).toContain("2.5 × CHF 115.00 ergibt CHF 287.50");
  });

  it("tolerates one Rappen of rounding per line", () => {
    const inv = invoice();
    inv.lines[1] = { description: "Arbeit", quantity: "0.333", unitPriceRappen: 1000, totalRappen: 334 };
    expect(rules({ ...inv, netRappen: 8500 + 334 + 45000, vat: [{ rateBp: 810, amountRappen: 4362 }], grossRappen: 8500 + 334 + 45000 + 4362 })).toEqual([]);
  });

  it("reports line totals that do not add up to the net total", () => {
    const f = checkInvoiceArithmetic(invoice({ netRappen: 85000, vat: [{ rateBp: 810, amountRappen: 6885 }], grossRappen: 91885 }));
    expect(f.map((x) => x.rule)).toEqual(["NET_SUM_MISMATCH"]);
    expect(f[0]).toMatchObject({ expectedRappen: 82250, actualRappen: 85000, differenceRappen: 2750 });
  });

  it("checks the VAT amount, allowing for VAT rounded per line", () => {
    expect(rules(invoice({ vat: [{ rateBp: 810, amountRappen: 6000 }], grossRappen: 88250 }))).toEqual(["VAT_AMOUNT_MISMATCH"]);
    // 3 lines at this rate: up to 2 Rappen from per-line rounding is not reported.
    expect(rules(invoice({ vat: [{ rateBp: 810, amountRappen: 6660 }], grossRappen: 88910 }))).toEqual([]);
  });

  it("checks the VAT rate against the document date", () => {
    expect(rules(invoice({ vat: [{ rateBp: 770, amountRappen: 6333 }], grossRappen: 88583 }))).toEqual(["VAT_RATE_PREVIOUS_PERIOD"]);
    expect(rules(invoice({ vat: [{ rateBp: 1900, amountRappen: 15628 }], grossRappen: 97878 }))).toEqual(["VAT_RATE_UNKNOWN"]);
    expect(checkInvoiceArithmetic(invoice({ vat: [{ rateBp: 770, amountRappen: 6333 }], grossRappen: 88583 }))[0].severity).toBe("LOW");
  });

  it("checks invoices with several VAT rates line by line", () => {
    const inv: InvoiceData = {
      documentDate: "2026-04-01",
      lines: [
        { description: "Reparatur", totalRappen: 100000, vatRateBp: 810 },
        { description: "Ersatzbuch", totalRappen: 5000, vatRateBp: 260 },
      ],
      netRappen: 105000,
      vat: [
        { rateBp: 810, baseRappen: 100000, amountRappen: 8100 },
        { rateBp: 260, baseRappen: 5000, amountRappen: 130 },
      ],
      grossRappen: 113230,
    };
    expect(checkInvoiceArithmetic(inv)).toEqual([]);
    expect(rules({ ...inv, vat: [inv.vat![0], { rateBp: 260, baseRappen: 5000, amountRappen: 405 }], grossRappen: 113505 })).toEqual(["VAT_AMOUNT_MISMATCH"]);
  });

  it("treats rounding of the total to 5 Rappen as normal, other differences as findings", () => {
    const rounded = checkInvoiceArithmetic(invoice({ grossRappen: 88910 }));
    expect(rounded.map((f) => [f.rule, f.severity])).toEqual([["ROUNDING_5_RAPPEN", "INFO"]]);
    expect(rules(invoice({ grossRappen: 88910, roundingRappen: -2 }))).toEqual([]);
    expect(rules(invoice({ grossRappen: 89912 }))).toEqual(["GROSS_TOTAL_MISMATCH"]);
  });

  it("checks receipts with VAT-inclusive prices against the gross total", () => {
    const receipt: InvoiceData = {
      documentDate: "2026-02-10",
      pricesIncludeVat: true,
      lines: [{ description: "Display-Ersatz", totalRappen: 32900 }, { description: "Arbeit", totalRappen: 4900 }],
      vat: [{ rateBp: 810, baseRappen: 37800, amountRappen: 2832 }], // 378.00 × 8.1/108.1 = 28.32
      grossRappen: 37800,
    };
    expect(checkInvoiceArithmetic(receipt)).toEqual([]);
    expect(rules({ ...receipt, grossRappen: 38800, vat: [{ rateBp: 810, baseRappen: 38800, amountRappen: 2907 }] })).toEqual(["GROSS_SUM_MISMATCH"]);
  });

  it("points out identical lines without calling them wrong", () => {
    const inv = invoice();
    inv.lines.push({ ...inv.lines[1] });
    const f = checkInvoiceArithmetic({ ...inv, netRappen: 111000, vat: [{ rateBp: 810, amountRappen: 8991 }], grossRappen: 119991 });
    expect(f.map((x) => x.rule)).toEqual(["DUPLICATE_LINE"]);
    expect(f[0]).toMatchObject({ severity: "LOW", lineIndex: 3 });
    expect(f[0].nextStep).toContain("zweimal erbracht");
  });

  it("does not treat unknown VAT as no VAT when checking the total", () => {
    expect(rules(invoice({ vat: undefined }))).toEqual([]);
    expect(rules(invoice({ vat: [], grossRappen: 82250 }))).toEqual([]); // invoice without VAT
    expect(rules(invoice({ vat: [], grossRappen: 88912 }))).toEqual(["GROSS_TOTAL_MISMATCH"]);
  });

  it("skips checks it cannot do instead of guessing missing figures", () => {
    expect(checkInvoiceArithmetic({ lines: [{ description: "Pauschale" }] })).toEqual([]);
    expect(checkInvoiceArithmetic({ lines: [{ description: "Arbeit", quantity: "2", unitPriceRappen: 10000 }], netRappen: 20000 })).toEqual([]);
  });
});
