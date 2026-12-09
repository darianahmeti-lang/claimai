import { describe, it, expect } from "vitest";
import { generateInvoiceCases, INVOICE_VARIANTS } from "@/ai/benchmark/invoice-cases";
import { runInvoiceAudit, scoreInvoiceBenchmark } from "@/ai/benchmark/invoice-score";
import { parseQrBill } from "@/domain/invoice/qr-bill";
import { isValidUid, isQrIban } from "@/domain/invoice/identifiers";
import { lineAmountRappen, parseQuantityMilli } from "@/domain/invoice/money";

const cases = generateInvoiceCases();

describe("synthetic invoice cases", () => {
  it("cover every variant at least twice, in all three languages, with unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    for (const v of INVOICE_VARIANTS) expect(cases.filter((c) => c.variant === v).length, v).toBeGreaterThanOrEqual(2);
    expect(new Set(cases.map((c) => c.lang))).toEqual(new Set(["de", "fr", "it"]));
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(JSON.stringify(generateInvoiceCases())).toBe(JSON.stringify(cases));
  });

  it("are synthetic and internally valid where no error is built in", () => {
    for (const c of cases) {
      const qr = parseQrBill(c.invoice.qrPayload!);
      expect(qr.ok, c.id).toBe(true);
      expect(isQrIban(c.invoice.issuer.iban), c.id).toBe(true);
      expect(isValidUid(c.invoice.issuer.uid), c.id).toBe(c.variant !== "uid-invalid");
      expect(c.invoice.issuer.name, c.id).toMatch(/Beispiel|Muster/);
      expect(c.invoice.text.join("\n"), c.id).not.toMatch(/@/);
      if (c.variant !== "line-total-error") {
        for (const l of c.invoice.lines) expect(l.totalRappen, c.id).toBe(lineAmountRappen(parseQuantityMilli(l.quantity!)!, l.unitPriceRappen!));
      }
    }
  });

  it("state an expectation for every built-in error and none for clean cases", () => {
    const withRule = (v: string) => cases.filter((c) => c.variant === v).every((c) => c.expected.invoiceRules.length > 0);
    for (const v of ["line-total-error", "net-sum-error", "vat-amount-error", "vat-rate-old", "gross-error", "duplicate-line", "uid-invalid", "qr-amount-mismatch", "qr-iban-mismatch"]) expect(withRule(v), v).toBe(true);
    for (const c of cases.filter((c) => c.variant === "clean" || c.variant.startsWith("estimate-"))) expect(c.expected.invoiceRules, c.id).toEqual([]);
    for (const c of cases.filter((c) => c.variant.startsWith("estimate-"))) expect(c.expected.comparison, c.id).not.toBeNull();
    for (const c of cases.filter((c) => c.variant === "duplicate-invoice")) expect(c.expected.duplicate).toBe("STRONG");
  });
});

describe("rule benchmark (engine on the cases' own data, no AI)", () => {
  // Regression guard: every built-in error is found exactly, nothing else.
  const summary = scoreInvoiceBenchmark(cases.map((c) => ({ c, run: runInvoiceAudit(c, c.invoice, c.quote) })));

  it("finds every built-in error and raises no other finding", () => {
    expect(summary.failedCases).toEqual([]);
    expect(summary.precision).toBe(1);
    expect(summary.recall).toBe(1);
    expect(summary.falseAlarmCases).toEqual([]);
  });

  it("compares every quote with its invoice exactly and finds every duplicate", () => {
    expect(summary.comparisonCasesExact).toBe(summary.comparisonCases);
    expect(summary.duplicatesFound).toBe(summary.duplicatesExpected);
    expect(summary.duplicateFalseAlarms).toBe(0);
  });

  it("counts a missed finding and a false alarm when the run differs", () => {
    const c = cases.find((x) => x.variant === "vat-amount-error")!;
    const s = scoreInvoiceBenchmark([{ c, run: { invoiceRules: ["GROSS_TOTAL_MISMATCH"], quoteRules: [], comparison: null, duplicate: null } }]);
    expect(s.recall).toBe(0);
    expect(s.precision).toBe(0);
    expect(s.failedCases).toEqual([c.id]);
  });
});
