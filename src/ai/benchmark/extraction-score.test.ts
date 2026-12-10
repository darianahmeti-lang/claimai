import { describe, it, expect } from "vitest";
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { invoiceCaseContext, auditFromAnalysis, runInvoiceAudit } from "@/ai/benchmark/invoice-score";
import { BudgetGuard, oracleExtraction, precision, recall, scoreExtraction } from "@/ai/benchmark/extraction-score";
import { AnthropicInvoiceExtractor, INVOICE_EXTRACTION_JSON_SCHEMA, costUsd, invoiceExtractionSchema, verifyInvoiceExtraction } from "@/ai/extraction/invoice-extraction";

const cases = generateInvoiceCases(36).slice(0, 18);
const run = (c: (typeof cases)[number], out = oracleExtraction(c)) => verifyInvoiceExtraction(invoiceExtractionSchema.parse(out), invoiceCaseContext(c).input);

describe("invoice extraction scoring", () => {
  it("scores a perfect reading as 100 % with sources found, and the engine then finds exactly the built-in errors", () => {
    for (const c of cases) {
      const ex = run(c);
      const s = scoreExtraction(c, ex);
      expect({ id: c.id, wrong: s.wrong, missing: s.missing, extra: s.extra, invented: s.invented }).toEqual({ id: c.id, wrong: 0, missing: 0, extra: 0, invented: 0 });
      expect(precision(s)).toBe(1);
      expect(recall(s)).toBe(1);
      expect(s.positionsWithVerifiedEvidence).toBe(s.positions);
      const engine = auditFromAnalysis(c, ex).run;
      const truth = runInvoiceAudit(c, c.invoice, c.quote);
      expect({ id: c.id, rules: [...engine.invoiceRules, ...engine.quoteRules].sort(), comparison: engine.comparison }).toEqual({
        id: c.id,
        rules: [...c.expected.invoiceRules].sort(),
        comparison: truth.comparison,
      });
    }
  });

  it("counts a figure that is not in the document as invented and wrong, an omitted one as missing, an added one as extra", () => {
    const c = cases[0];
    const out = oracleExtraction(c);
    out.lineItems[0] = { ...out.lineItems[0], amount: "999.95" };
    out.documents[0].invoice.netTotal = "";
    out.lineItems.push({ ...out.lineItems[1] });
    const s = scoreExtraction(c, run(c, out));
    expect(s.invented).toBe(1);
    expect(s.wrong).toBeGreaterThanOrEqual(1);
    expect(s.missing).toBeGreaterThanOrEqual(1);
    expect(s.extra).toBe(3);
    expect(s.deviations.join("\n")).toContain("line 1 amount: expected");
    // The invented total fails verification: its quote does not contain it.
    expect(run(c, out).lineItems[0].verification).not.toBe("VERIFIED");
  });

  it("stops before a request could exceed the budget", () => {
    const g = new BudgetGuard(1);
    expect(g.allows(0.4)).toBe(true);
    g.record(0.7);
    expect(g.allows(0.3)).toBe(true);
    expect(g.allows(0.31)).toBe(false);
  });

  it("prices tokens at the list prices of both models", () => {
    expect(costUsd("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(3);
    expect(costUsd("claude-haiku-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(0.15);
    expect(() => costUsd("unknown", { inputTokens: 1, outputTokens: 1 })).toThrow();
  });

  it("asks for the extraction only: no summary, findings, recommendation or draft in schema or prompt", () => {
    const body = new AnthropicInvoiceExtractor("test-key", "claude-haiku-5-5", { effort: "medium", maxTokens: 8000 }).buildBody(invoiceCaseContext(cases[11]).input);
    expect(Object.keys(INVOICE_EXTRACTION_JSON_SCHEMA.properties)).toEqual(["lineItems", "documents"]);
    const sent = JSON.stringify(body);
    for (const absent of ["summary", "draftResponse", "recommendation", "missingInformation", "findings"]) expect(sent).not.toContain(`"${absent}"`);
    expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 8000, output_config: { effort: "medium", format: { type: "json_schema" } } });
    // Only the documents go along: no claim form, no policy data.
    expect(sent).toContain("Devis n° 2026-392");
    expect(sent).not.toContain("CLAIM_FORM ");
    expect(sent).not.toContain("POLICY_DATA");
  });
});

describe("hard invoice layouts", () => {
  it("keep the printed values of their base case and are scored 100 % for a perfect reader, with the expected engine findings", async () => {
    const { generateHardInvoiceCases } = await import("@/ai/benchmark/invoice-cases-hard");
    const hard = generateHardInvoiceCases({ count: 18, scans: 0 });
    expect(new Set(hard.map((c) => c.layout))).toEqual(new Set(["table", "multiline", "noise", "swiss-typo"]));
    for (const c of hard) {
      const base = cases.find((b) => b.id === c.baseId)!;
      expect(c.invoice.lines).toEqual(base.invoice.lines); // truth unchanged
      expect(c.invoice.text).not.toEqual(base.invoice.text); // layout changed
      const ex = run(c);
      const s = scoreExtraction(c, ex);
      expect({ id: c.id, wrong: s.wrong, missing: s.missing, invented: s.invented, verified: s.positionsWithVerifiedEvidence }).toEqual({ id: c.id, wrong: 0, missing: 0, invented: 0, verified: s.positions });
      const engine = auditFromAnalysis(c, ex).run;
      expect({ id: c.id, rules: [...engine.invoiceRules, ...engine.quoteRules].sort() }).toEqual({ id: c.id, rules: [...c.expected.invoiceRules].sort() });
    }
    expect(hard.find((c) => c.layout === "swiss-typo")!.invoice.text.join("\n")).toMatch(/Fr\. \d+’\d{3}\.\d{2}|Fr\. \d+\.\d{2}/);
  });
});
