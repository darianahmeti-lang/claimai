import { describe, it, expect } from "vitest";
import { auditInvoices } from "@/ai/analysis/invoice-audit";
import { REFER_CODES } from "@/ai/analysis/checks";
import { runClaimAnalysis } from "@/ai/analysis/pipeline";
import { MockAIProvider } from "@/ai/mock-provider";
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { auditFromAnalysis, invoiceCaseContext, scoreInvoiceBenchmark } from "@/ai/benchmark/invoice-score";
import type { ClaimAnalysis } from "@/ai/analysis/schema";
import type { PromptInput } from "@/ai/analysis/prompts";

const text = [
  "Sanitär Beispiel AG, 8400 Winterthur",
  "Rechnung Nr. 2026-308 vom 01.04.2026",
  "Arbeit Sanitärmonteur 1.5 h à CHF 115.00 CHF 172.50",
  "Bautrockner Miete 5 Tag à CHF 90.00 CHF 500.00",
  "Zwischensumme CHF 672.50",
  "MWST 8.1% CHF 54.47",
  "Total CHF 726.97",
].join("\n");
const input: PromptInput = {
  claim: { claimType: "Haushalt", description: "Wasserschaden.", amountCents: 72697, currency: "CHF", incidentDate: "2026-03-20T00:00:00.000Z", location: null },
  policy: null,
  documents: [{ documentId: "inv", filename: "rechnung.pdf", mimeType: "application/pdf", text, images: [], truncated: false }],
};
const found = (quote: string) => [{ source: "DOCUMENT" as const, documentId: "inv", quote, found: true }];
const line = (description: string, amount: string, quote: string, extra: Partial<ClaimAnalysis["lineItems"][number]> = {}) =>
  ({ description, amount, currency: "CHF", documentId: "inv", evidence: found(quote), verification: "VERIFIED", quantity: "", unitPrice: "", ...extra }) as ClaimAnalysis["lineItems"][number];
const doc = (invoice: Partial<ClaimAnalysis["documents"][number]["invoice"]> = {}) =>
  [{ documentId: "inv", documentType: "INVOICE", documentDate: "2026-04-01", readable: true, summary: "Rechnung", filename: "rechnung.pdf", dateVerification: "VERIFIED", invoice: { number: "2026-308", netTotal: "672.50", vatRate: "8.1", vatAmount: "54.47", grossTotal: "726.97", ...invoice } }] as ClaimAnalysis["documents"];

describe("invoice audit in the analysis", () => {
  const lines = [
    line("Arbeit Sanitärmonteur", "172.50", "Arbeit Sanitärmonteur 1.5 h à CHF 115.00 CHF 172.50", { quantity: "1.5", unitPrice: "115.00" }),
    line("Bautrockner Miete", "500.00", "Bautrockner Miete 5 Tag à CHF 90.00 CHF 500.00", { quantity: "5", unitPrice: "90.00" }),
  ];

  it("checks the figures the model read and cites the line", () => {
    const { audit, findings } = auditInvoices(lines, doc(), input);
    expect(findings.map((f) => [f.code, f.severity, f.source])).toEqual([["LINE_TOTAL_MISMATCH", "MEDIUM", "RULES"]]);
    expect(findings[0].evidence[0].quote).toContain("Bautrockner Miete 5 Tag");
    expect(audit.documents[0]).toMatchObject({ checkedLines: 2, totalLines: 2, totalsChecked: true });
  });

  it("never computes with a figure that is not in the document", () => {
    // The model "read" a unit price of 100.00 that the document does not state: no line check.
    const invented = [lines[0], { ...lines[1], unitPrice: "100.00" }];
    expect(auditInvoices(invented, doc(), input).findings).toEqual([]);
    // A line total the model invented fails verification upstream (quote not in the text) and is not used.
    const inventedTotal = { ...line("Bautrockner Miete", "450.00", "Bautrockner Miete CHF 450.00"), verification: "UNVERIFIED" as const, evidence: [{ source: "DOCUMENT" as const, documentId: "inv", quote: "Bautrockner Miete CHF 450.00", found: false }] };
    expect(auditInvoices([lines[0], inventedTotal], doc(), input).findings).toEqual([]);
    expect(auditInvoices(lines, doc({ grossTotal: "700.00" }), input).audit.documents[0].totalsChecked).toBe(false);
  });

  it("does not sum lines against the subtotal when not every line was confirmed", () => {
    const unconfirmed = [lines[0], { ...lines[1], verification: "UNVERIFIED" as const }];
    const { findings, audit } = auditInvoices(unconfirmed, doc({ netTotal: "999.00" }), input);
    expect(findings.map((f) => f.code)).not.toContain("NET_SUM_MISMATCH");
    expect(audit.documents[0]).toMatchObject({ checkedLines: 1, totalLines: 2 });
  });

  it("reads unit, UID and IBAN deterministically, not from the model", () => {
    const withIds = { ...input, documents: [{ ...input.documents[0], text: `${text}\nMWST-Nr. CHE-123.456.789 MWST\nIBAN CH93 0076 2011 6238 5295 7` }] };
    const { findings } = auditInvoices(lines, doc(), withIds);
    expect(findings.map((f) => f.code)).toContain("UID_INVALID"); // check digit of 789 is wrong
    expect(findings.map((f) => f.code)).not.toContain("IBAN_INVALID");
  });

  it("treats an unread VAT line as unknown, not as zero", () => {
    expect(auditInvoices(lines.slice(0, 1), doc({ vatRate: "", vatAmount: "", netTotal: "", grossTotal: "726.97" }), input).findings).toEqual([]);
  });

  it("raises the recommendation and keeps the result in the stored analysis", async () => {
    const c = generateInvoiceCases().find((x) => x.variant === "line-total-error")!;
    const { analysis } = await runClaimAnalysis(new MockAIProvider(), invoiceCaseContext(c));
    expect(analysis.findings.some((f) => f.code === "LINE_TOTAL_MISMATCH")).toBe(true);
    expect(analysis.recommendation.action).not.toBe("REVIEW_STANDARD");
    expect(analysis.invoiceAudit?.documents[0].kind).toBe("INVOICE");
  });

  it("reports an invoice well above its quote", async () => {
    const c = generateInvoiceCases().find((x) => x.variant === "estimate-new-item")!;
    const { analysis } = await runClaimAnalysis(new MockAIProvider(), invoiceCaseContext(c));
    expect(analysis.invoiceAudit?.comparison?.rows.some((r) => r.outcome === "NEW_IN_INVOICE")).toBe(true);
    expect(analysis.findings.some((f) => f.code === "ESTIMATE_NEW_IN_INVOICE")).toBe(true);
    // The quote's positions repeat on the invoice by nature: not double billing.
    expect(analysis.findings.some((f) => f.code === "DUPLICATE_LINE_ITEM")).toBe(false);
  });
});

describe("invoice benchmark, full chain with the demo simulation", () => {
  // Regression guard for the chain extraction → confirmation → engine. The
  // simulation reads by fixed patterns; this says nothing about a model.
  it("finds every built-in error with no false alarm", async () => {
    const cases = generateInvoiceCases();
    const results = [];
    let fields = 0;
    let correct = 0;
    for (const c of cases) {
      const { analysis } = await runClaimAnalysis(new MockAIProvider(), invoiceCaseContext(c));
      const r = auditFromAnalysis(c, analysis);
      results.push({ c, run: r.run });
      fields += r.extraction.fields;
      correct += r.extraction.correct;
    }
    const s = scoreInvoiceBenchmark(results);
    expect(s.failedCases).toEqual([]);
    expect([s.precision, s.recall, s.falseAlarmCases.length]).toEqual([1, 1, 0]);
    expect(correct).toBe(fields);
  });
});

describe("invoice without a printed subtotal", () => {
  const items = ["Ersatz Zulaufschlauch CHF 85.00", "Arbeit Monteur 2.5 h CHF 287.50", "Trocknungsgerät 5 Tage CHF 1'000.00"];
  const withTotals = (...tail: string[]): PromptInput => ({
    ...input,
    documents: [{ ...input.documents[0], text: ["Sanitär Muster AG", "Rechnung Nr. 2026-118 vom 18.03.2026", ...items, ...tail].join("\n") }],
  });
  const read = [line("Ersatz Zulaufschlauch", "85.00", items[0]), line("Arbeit Monteur", "287.50", items[1]), line("Trocknungsgerät 5 Tage", "1000.00", items[2])];
  const totals = (vatAmount: string, grossTotal: string) => doc({ netTotal: "", vatRate: "8.1", vatAmount, grossTotal });

  it("takes lines that add up to total minus VAT as net prices and checks the VAT on them", () => {
    const { findings, audit } = auditInvoices(read, totals("30.20", "1402.70"), withTotals("MWST 8.1% CHF 30.20", "Total CHF 1'402.70"));
    expect(findings.map((f) => f.code)).toEqual(["VAT_AMOUNT_MISMATCH"]);
    expect(findings[0].description).toContain("MWST 8.1 % auf CHF 1'372.50 ergibt CHF 111.17, ausgewiesen sind CHF 30.20");
    expect(findings[0].evidence[0].quote).toBe("MWST 8.1% CHF 30.20");
    expect(audit.documents[0].totalsChecked).toBe(true);

    const ok = auditInvoices(read, totals("111.17", "1483.67"), withTotals("MWST 8.1% CHF 111.17", "Total CHF 1'483.67"));
    expect(ok.findings).toEqual([]);
    expect(ok.audit.documents[0].totalsChecked).toBe(true);
  });

  it("takes lines that add up to the total as VAT-inclusive prices", () => {
    const ok = auditInvoices(read, totals("102.84", "1372.50"), withTotals("Total CHF 1'372.50", "inkl. MWST 8.1% CHF 102.84"));
    expect(ok.findings).toEqual([]);
    expect(ok.audit.documents[0].totalsChecked).toBe(true);

    const wrong = auditInvoices(read, totals("30.20", "1372.50"), withTotals("Total CHF 1'372.50", "inkl. MWST 8.1% CHF 30.20"));
    expect(wrong.findings.map((f) => f.code)).toEqual(["VAT_AMOUNT_MISMATCH"]);
    expect(wrong.findings[0].description).toContain("In CHF 1'372.50 enthaltene MWST 8.1 % beträgt CHF 102.84");
  });

  it("derives nothing when the lines fit neither reading or one is not confirmed", () => {
    // A line the model missed: the sum fits neither net nor gross, so no VAT base is assumed.
    const missed = auditInvoices(read.slice(0, 2), totals("30.20", "1402.70"), withTotals("MWST 8.1% CHF 30.20", "Total CHF 1'402.70"));
    expect(missed.findings).toEqual([]);
    expect(missed.audit.documents[0].totalsChecked).toBe(false);
    // An unconfirmed line: the lines are not complete, nothing is derived.
    const unconfirmed = [read[0], read[1], { ...read[2], verification: "UNVERIFIED" as const }];
    expect(auditInvoices(unconfirmed, totals("30.20", "1402.70"), withTotals("MWST 8.1% CHF 30.20", "Total CHF 1'402.70")).findings).toEqual([]);
    // A rate that is not printed: VAT stays unknown.
    expect(auditInvoices(read, totals("30.20", "1402.70"), withTotals("MWST CHF 30.20", "Total CHF 1'402.70")).findings).toEqual([]);
  });
});

describe("invoice QR code against the printed invoice", () => {
  // A QR reference (QRR) needs a QR-IBAN; an ordinary account pays without reference (NON).
  const qrPayload = (amount: string, iban = "CH4431999123000889012") =>
    ["SPC", "0200", "1", iban, "S", "Sanitär Beispiel AG", "", "", "8400", "Winterthur", "CH", "", "", "", "", "", "", "", amount, "CHF", "", "", "", "", "", "", "",
      ...(iban.startsWith("CH443") ? ["QRR", "210000000003139471430009017"] : ["NON", ""]), "", "EPD", "//S1/10/2026-308/11/260401"].join("\n");
  const withQr = (payload: string | null, textOverride?: string): PromptInput => ({
    ...input,
    documents: [{ ...input.documents[0], text: textOverride ?? `${text}\nIBAN CH44 3199 9123 0008 8901 2`, qrBillPayload: payload }],
  });
  const lines = [
    line("Arbeit Sanitärmonteur", "172.50", "Arbeit Sanitärmonteur 1.5 h à CHF 115.00 CHF 172.50", { quantity: "1.5", unitPrice: "115.00" }),
    line("Bautrockner Miete", "450.00", "Bautrockner Miete 5 Tag à CHF 90.00 CHF 500.00"),
  ];

  it("finds nothing when the QR code matches, and says what it compared", () => {
    const { audit, findings } = auditInvoices(lines, doc(), withQr(qrPayload("726.97")));
    expect(findings.map((f) => f.code)).not.toContain("QR_AMOUNT_MISMATCH");
    expect(audit.documents[0].qrBill).toMatchObject({ valid: true, iban: "CH4431999123000889012", isQrIban: true, amountRappen: 72697, reference: "210000000003139471430009017", comparedWith: ["amount", "account", "invoiceNumber", "date"] });
  });

  it("reports a QR amount and a QR account that differ from the print, citing the printed line", () => {
    const amount = auditInvoices(lines, doc(), withQr(qrPayload("762.97"))).findings.find((f) => f.code === "QR_AMOUNT_MISMATCH")!;
    expect(amount).toMatchObject({ severity: "MEDIUM", source: "RULES" });
    expect(amount.description).toContain("Der QR-Code verlangt CHF 762.97, die Rechnung weist CHF 726.97 aus.");
    expect(amount.evidence[0].quote).toBe("Total CHF 726.97");
    const account = auditInvoices(lines, doc(), withQr(qrPayload("726.97", "CH9300762011623852957"))).findings.find((f) => f.code === "QR_IBAN_MISMATCH")!;
    expect(REFER_CODES.has("QR_IBAN_MISMATCH")).toBe(true); // payment diversion goes to a specialist
    expect(account.severity).toBe("HIGH");
    expect(account.evidence[0].quote).toBe("IBAN CH44 3199 9123 0008 8901 2");
  });

  it("reports a code that is not a valid Swiss QR-bill, and compares nothing it could not confirm in the text", () => {
    const invalid = auditInvoices(lines, doc(), withQr("SPC\n0100\n1\nXX"));
    expect(invalid.findings.map((f) => f.code)).toContain("QR_BILL_INVALID");
    expect(invalid.audit.documents[0].qrBill?.valid).toBe(false);
    // A scan: no text layer, so no printed value is confirmed (the pipeline marks the date unverified too) —
    // the QR data is shown, nothing is compared or reported.
    const scan = auditInvoices([], [{ ...doc()[0], dateVerification: "UNVERIFIED" }], withQr(qrPayload("999.00"), ""));
    expect(scan.findings.filter((f) => f.code?.startsWith("QR_"))).toEqual([]);
    expect(scan.audit.documents[0].qrBill).toMatchObject({ valid: true, amountRappen: 99900, comparedWith: [] });
    // Quotes carry no QR check.
    expect(auditInvoices(lines, [{ ...doc()[0], documentType: "QUOTE" }], withQr(qrPayload("1.00"))).audit.documents[0].qrBill).toBeNull();
  });
});
