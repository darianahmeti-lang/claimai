import { describe, it, expect } from "vitest";
import { compareEstimateWithInvoice, lineSimilarity, normalizeUnit } from "@/domain/invoice/compare";
import type { InvoiceLine } from "@/domain/invoice/types";

const quote: InvoiceLine[] = [
  { description: "Stossstange hinten ersetzen", quantity: "1", unit: "Stk", unitPriceRappen: 185000, totalRappen: 185000 },
  { description: "Arbeit Carrosserie", quantity: "3", unit: "h", unitPriceRappen: 12000, totalRappen: 36000 },
  { description: "Kleinmaterial", totalRappen: 4550 },
];

describe("quote versus invoice", () => {
  it("pairs differently worded lines and reports changes in quantity, price and new lines", () => {
    const invoice: InvoiceLine[] = [
      { description: "Ersatz Stossstange hinten", quantity: "1", unit: "Stk", unitPriceRappen: 185000, totalRappen: 185000 },
      { description: "Arbeitszeit Carrosserie", quantity: "4.5", unit: "Std", unitPriceRappen: 12000, totalRappen: 54000 },
      { description: "Kleinmaterial", totalRappen: 6000 },
      { description: "Entsorgung Altteile", totalRappen: 3500 },
    ];
    const r = compareEstimateWithInvoice(quote, invoice);
    expect(r.rows.map((x) => [x.outcome, x.estimateIndex, x.invoiceIndex])).toEqual([
      ["UNCHANGED", 0, 0],
      ["QUANTITY_CHANGED", 1, 1],
      ["TOTAL_CHANGED", 2, 2],
      ["NEW_IN_INVOICE", null, 3],
    ]);
    expect(r.rows[1].message).toBe("«Arbeitszeit Carrosserie»: Menge 3 → 4.5 Std, Betrag CHF 360.00 → CHF 540.00 (+CHF 180.00).");
    expect(r.rows[3].message).toContain("nicht in der Offerte (CHF 35.00)");
    expect(r).toMatchObject({ estimateTotalRappen: 225550, invoiceTotalRappen: 248500, deltaRappen: 22950, deltaPermille: 102 });
  });

  it("reports a changed unit price and quoted work that was not invoiced", () => {
    const invoice: InvoiceLine[] = [{ description: "Stossstange hinten ersetzen", quantity: "1", unit: "Stk", unitPriceRappen: 199000, totalRappen: 199000 }];
    const r = compareEstimateWithInvoice(quote, invoice);
    expect(r.rows.map((x) => x.outcome)).toEqual(["PRICE_CHANGED", "NOT_INVOICED", "NOT_INVOICED"]);
    expect(r.rows[0].message).toContain("Einzelpreis CHF 1'850.00 → CHF 1'990.00");
  });

  it("does not guess when two invoice lines fit one quoted line equally well", () => {
    const r = compareEstimateWithInvoice(
      [{ description: "Malerarbeiten Wand Küche", totalRappen: 80000 }],
      [
        { description: "Malerarbeiten Wand Küche Nord", totalRappen: 40000 },
        { description: "Malerarbeiten Wand Küche Süd", totalRappen: 45000 },
      ],
    );
    expect(r.rows[0].outcome).toBe("UNCLEAR");
    expect(r.rows[0].message).toContain("Bitte manuell zuordnen");
  });

  it("never pairs lines that only look weakly alike", () => {
    const r = compareEstimateWithInvoice([{ description: "Trocknungsgerät 5 Tage", totalRappen: 45000 }], [{ description: "Bautrockner Miete", totalRappen: 45000 }]);
    expect(r.rows.map((x) => x.outcome)).toEqual(["NEW_IN_INVOICE", "NOT_INVOICED"]);
  });

  it("works across languages and word order, and normalises units", () => {
    expect(lineSimilarity({ description: "Remplacement pare-chocs arrière" }, { description: "Pare-chocs arrière, remplacement" })).toBe(1);
    expect(normalizeUnit("Std.")).toBe("h");
    expect(normalizeUnit("heures")).toBe("h");
    expect(normalizeUnit("m²")).toBe("m2");
    expect(normalizeUnit("Pauschal")).toBe("lump");
    // A unit that clearly differs lowers the similarity.
    expect(lineSimilarity({ description: "Arbeit Monteur", unit: "h" }, { description: "Arbeit Monteur", unit: "Stk" })).toBeLessThan(
      lineSimilarity({ description: "Arbeit Monteur", unit: "h" }, { description: "Arbeit Monteur", unit: "Std" }),
    );
  });

  it("handles empty documents", () => {
    expect(compareEstimateWithInvoice([], [])).toEqual({ rows: [], estimateTotalRappen: 0, invoiceTotalRappen: 0, deltaRappen: 0, deltaPermille: null });
  });
});
