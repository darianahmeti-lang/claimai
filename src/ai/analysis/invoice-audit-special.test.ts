import { describe, it, expect } from "vitest";
import { auditInvoices, printedVatLines } from "@/ai/analysis/invoice-audit";
import { buildSourceIndex, quoteSupports, verifyValue } from "@/ai/analysis/verify";
import { parseSignedNumbers } from "@/ai/analysis/swiss-formats";
import type { PromptInput } from "@/ai/analysis/prompts";

/**
 * Discount lines, credit notes and invoices with several VAT rates. Before
 * these fixes a negative amount was never confirmed against the text (so
 * discounts and credit notes went unchecked), and an invoice with two VAT
 * rates was reported as wrong although its figures add up.
 */

const NO_INVOICE = { number: "", netTotal: "", vatRate: "", vatAmount: "", grossTotal: "" };

function audit(text: string, positions: [quote: string, amount: string][], invoice: Partial<typeof NO_INVOICE>) {
  const input: PromptInput = {
    claim: { claimType: "Haushalt", description: "Wasserschaden.", amountCents: null, currency: "CHF", incidentDate: "2026-03-01T00:00:00.000Z", location: null },
    policy: null,
    documents: [{ documentId: "d", filename: "rechnung.pdf", mimeType: "application/pdf", text, images: [], truncated: false }],
  };
  const index = buildSourceIndex(input, false);
  const lineItems = positions.map(([quote, amount]) => {
    const evidence = [{ source: "DOCUMENT" as const, documentId: "d", quote }];
    return { description: quote, amount, quantity: "", unitPrice: "", currency: "CHF", documentId: "d", evidence, ...verifyValue("amount", amount, evidence, index) };
  });
  const documents = [
    { documentId: "d", documentType: "INVOICE" as const, documentDate: "2026-03-18", readable: true, summary: "", filename: "rechnung.pdf", dateVerification: "VERIFIED" as const, invoice: { ...NO_INVOICE, ...invoice } },
  ];
  const r = auditInvoices(lineItems, documents, input);
  return { codes: r.findings.map((f) => f.code), doc: r.audit.documents[0], lineItems };
}

describe("signed amounts", () => {
  it("reads the printed sign", () => {
    expect(parseSignedNumbers("Rabatt 5 % CHF -120.00")).toContain(-120);
    expect(parseSignedNumbers("Abzug – CHF 120.00")).toContain(-120);
    expect(parseSignedNumbers("Skonto 120.00-")).toContain(-120);
    expect(parseSignedNumbers("Pauschale Fr. 120.–")).toEqual([120]); // 120 francs, not negative
    expect(parseSignedNumbers("UID CHE-123.456.789")).not.toContain(-123.45);
  });

  it("confirms a negative amount only where it is printed with its minus", () => {
    expect(quoteSupports("amount", "-120.00", "Rabatt 5 % CHF -120.00")).toBe(true);
    expect(quoteSupports("amount", "-120.00", "Rabatt 120.00-")).toBe(true);
    expect(quoteSupports("amount", "-120.00", "Arbeit CHF 120.00")).toBe(false);
  });
});

describe("discount lines and credit notes", () => {
  const discount = "Arbeit CHF 2'400.00\nRabatt 5 % CHF -120.00\nZwischensumme CHF 2'280.00\nMWST 8.1 % CHF 184.68\nTotal CHF 2'464.68";
  const totals = { netTotal: "2280.00", vatRate: "8.1", vatAmount: "184.68", grossTotal: "2464.68" };

  it("checks an invoice with a discount line, and finds nothing where it adds up", () => {
    const r = audit(discount, [["Arbeit CHF 2'400.00", "2400.00"], ["Rabatt 5 % CHF -120.00", "-120.00"]], totals);
    expect(r.lineItems.map((l) => l.verification)).toEqual(["VERIFIED", "VERIFIED"]);
    expect(r.doc).toMatchObject({ checkedLines: 2, totalLines: 2, totalsChecked: true });
    expect(r.codes).toEqual([]);
  });

  it("uses the printed minus when the discount was read without it", () => {
    const r = audit(discount, [["Arbeit CHF 2'400.00", "2400.00"], ["Rabatt 5 % CHF -120.00", "120.00"]], totals);
    expect(r.codes).not.toContain("NET_SUM_MISMATCH");
  });

  it("still finds a discount that does not add up", () => {
    const wrong = discount.replace("Zwischensumme CHF 2'280.00", "Zwischensumme CHF 2'380.00");
    const r = audit(wrong, [["Arbeit CHF 2'400.00", "2400.00"], ["Rabatt 5 % CHF -120.00", "-120.00"]], { ...totals, netTotal: "2380.00" });
    expect(r.codes).toContain("NET_SUM_MISMATCH");
  });

  it("checks a credit note (all amounts negative)", () => {
    const credit = "Gutschrift Nr. 77\nRückvergütung Material CHF -500.00\nZwischensumme CHF -500.00\nMWST 8.1 % CHF -40.50\nTotal CHF -540.50";
    const ok = audit(credit, [["Rückvergütung Material CHF -500.00", "-500.00"]], { netTotal: "-500.00", vatRate: "8.1", vatAmount: "-40.50", grossTotal: "-540.50" });
    expect(ok.doc.totalsChecked).toBe(true);
    expect(ok.codes).toEqual([]);
    const wrongVat = credit.replace("-40.50", "-45.00").replace("-540.50", "-545.00");
    const bad = audit(wrongVat, [["Rückvergütung Material CHF -500.00", "-500.00"]], { netTotal: "-500.00", vatRate: "8.1", vatAmount: "-45.00", grossTotal: "-545.00" });
    expect(bad.codes).toContain("VAT_AMOUNT_MISMATCH");
  });
});

describe("several VAT rates", () => {
  const twoRates = "Reparatur CHF 1'000.00\nFachbuch CHF 100.00\nZwischensumme CHF 1'100.00\nMWST 8.1 % auf 1'000.00 CHF 81.00\nMWST 2.6 % auf 100.00 CHF 2.60\nTotal CHF 1'183.60";
  const positions: [string, string][] = [["Reparatur CHF 1'000.00", "1000.00"], ["Fachbuch CHF 100.00", "100.00"]];

  it("reads every VAT line from the text, not only the one rate the model holds", () => {
    expect(printedVatLines(twoRates.split("\n"))).toEqual([
      { rateBp: 810, baseRappen: 100000, amountRappen: 8100 },
      { rateBp: 260, baseRappen: 10000, amountRappen: 260 },
    ]);
    const r = audit(twoRates, positions, { netTotal: "1100.00", vatRate: "8.1", vatAmount: "81.00", grossTotal: "1183.60" });
    expect(r.codes).toEqual([]);
    expect(r.doc.totalsChecked).toBe(true);
  });

  it("finds a wrong amount at the second rate", () => {
    const wrong = twoRates.replace("CHF 2.60", "CHF 3.60").replace("1'183.60", "1'184.60");
    const r = audit(wrong, positions, { netTotal: "1100.00", vatRate: "8.1", vatAmount: "81.00", grossTotal: "1184.60" });
    expect(r.codes).toEqual(["VAT_AMOUNT_MISMATCH"]);
  });

  it("checks nothing it cannot read for certain", () => {
    // The same rate on two lines, and a total line naming a rate: no amount is guessed, so no false alarm.
    const text =
      "Arbeit CHF 1'000.00\nMaterial CHF 500.00\nBuch CHF 100.00\nZwischensumme CHF 1'600.00\nMWST 8.1 % Arbeit CHF 81.00\nMWST 8.1 % Material CHF 40.50\nMWST 2.6 % CHF 2.60\nMWST 0 % CHF 0.00\nTotal inkl. 8.1 % MWST CHF 1'724.10";
    const vat = printedVatLines(text.split("\n"));
    expect(vat).toEqual([
      { rateBp: 810, baseRappen: null, amountRappen: null },
      { rateBp: 260, baseRappen: null, amountRappen: 260 },
    ]);
    const r = audit(text, [["Arbeit CHF 1'000.00", "1000.00"], ["Material CHF 500.00", "500.00"], ["Buch CHF 100.00", "100.00"]], {
      netTotal: "1600.00",
      vatRate: "8.1",
      vatAmount: "81.00",
      grossTotal: "1724.10",
    });
    expect(r.codes).toEqual([]);
    expect(r.doc.totalsChecked).toBe(false);
  });
});
