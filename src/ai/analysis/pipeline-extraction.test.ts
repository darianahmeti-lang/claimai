import { describe, it, expect } from "vitest";
import { runClaimAnalysis } from "@/ai/analysis/pipeline";
import { MockAIProvider } from "@/ai/mock-provider";
import type { AIProvider } from "@/ai/provider";
import type { PromptInput } from "@/ai/analysis/prompts";
import { extractTiered, type InvoiceExtractor } from "@/ai/extraction/tiered-extraction";
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { invoiceCaseContext } from "@/ai/benchmark/invoice-score";
import { oracleExtraction } from "@/ai/benchmark/extraction-score";

/**
 * The tiered invoice extraction inside the claim analysis: its reading of
 * invoices and quotes replaces the analysis model's, and goes through the
 * same checks (quotes against the text, deterministic recalculation).
 */

const c = generateInvoiceCases(36).find((x) => x.quote)!;
const base = invoiceCaseContext(c);
const usage = { inputTokens: 3000, outputTokens: 1500 };

/** The analysis model gets every position wrong (an amount no document states). */
const sloppyProvider: AIProvider = {
  name: "test",
  model: "sloppy",
  acceptsImages: true,
  async analyze(input) {
    const r = await new MockAIProvider().analyze(input);
    r.analysis.lineItems = r.analysis.lineItems.map((li) => ({ ...li, amount: "1.00" }));
    return r;
  },
};

function extractor(model: string, seen: PromptInput[] = []): InvoiceExtractor {
  return {
    model,
    async extract(input) {
      seen.push(input as PromptInput);
      return { output: oracleExtraction(c), usage, latencyMs: 5, attempts: 1 };
    },
  };
}
const tiered = (seen: PromptInput[] = []) => (input: PromptInput) =>
  extractTiered(extractor("claude-haiku-5-5", seen), extractor("claude-sonnet-5-5"), input);

const docId = (kind: "quote" | "invoice") => `${c.id}-${kind}`;

describe("claim analysis with the tiered invoice extraction", () => {
  it("uses the extraction's positions and totals for the invoices and quotes it read", async () => {
    const without = await runClaimAnalysis(sloppyProvider, base);
    expect(without.invoiceExtraction).toBeNull();
    expect(without.analysis.lineItems.every((li) => li.amount === "1.00")).toBe(true);

    const run = await runClaimAnalysis(sloppyProvider, base, { extractInvoices: tiered() });
    const truth = oracleExtraction(c).lineItems.map((li) => li.amount);
    expect(run.analysis.lineItems.map((li) => li.amount)).toEqual(truth);
    expect(run.analysis.lineItems.every((li) => li.verification === "VERIFIED")).toBe(true);
    const invoice = run.analysis.invoiceAudit?.documents.find((d) => d.documentId === docId("invoice"));
    expect(invoice?.totalsChecked).toBe(true);
    expect(run.invoiceExtraction).toMatchObject({ documents: 2, usedModel: "claude-haiku-5-5", fallbackReasons: [], error: null });
    expect(run.invoiceExtraction?.costUsd).toBeCloseTo((3000 * 0.1 + 1500 * 0.5) / 1e6);
  });

  it("sends only invoices, quotes and documents with a QR code, not photos or letters", async () => {
    const photo = { documentId: "photo", filename: "schaden.jpg", mimeType: "image/jpeg", text: "", images: [{ mimeType: "image/jpeg" as const, base64: "AAAA", page: null }], truncated: false };
    const letter = { documentId: "letter", filename: "brief.pdf", mimeType: "application/pdf", text: "Sehr geehrte Damen und Herren, anbei die Unterlagen zum Wasserschaden.", images: [], truncated: false };
    const ctx = { ...base, input: { ...base.input, documents: [...base.input.documents, photo, letter] } };
    const seen: PromptInput[] = [];
    const run = await runClaimAnalysis(sloppyProvider, ctx, { extractInvoices: tiered(seen) });
    expect(seen).toHaveLength(1);
    expect(seen[0].documents.map((d) => d.documentId).sort()).toEqual([docId("invoice"), docId("quote")].sort());
    // A text document goes to the low-cost model; the photo was not sent, so nothing went to the fallback.
    expect(run.invoiceExtraction?.calls.map((x) => x.model)).toEqual(["claude-haiku-5-5"]);
  });

  it("keeps the analysis model's positions when the extraction fails", async () => {
    const failing = async () => {
      throw new Error("network down");
    };
    const run = await runClaimAnalysis(sloppyProvider, base, { extractInvoices: failing });
    expect(run.analysis.lineItems.length).toBeGreaterThan(0);
    expect(run.analysis.lineItems.every((li) => li.amount === "1.00")).toBe(true);
    expect(run.invoiceExtraction).toMatchObject({ usedModel: null, error: "network down", costUsd: 0 });
  });

  it("does not call the extraction for a claim without invoices or quotes", async () => {
    const ctx = { ...base, input: { ...base.input, documents: [] } };
    let called = false;
    const run = await runClaimAnalysis(sloppyProvider, ctx, {
      extractInvoices: async (input) => {
        called = true;
        return tiered()(input);
      },
    });
    expect(called).toBe(false);
    expect(run.invoiceExtraction).toBeNull();
  });
});
