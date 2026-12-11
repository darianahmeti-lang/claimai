import { describe, it, expect } from "vitest";
import { extractTiered, type InvoiceExtractor } from "@/ai/extraction/tiered-extraction";
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { invoiceCaseContext } from "@/ai/benchmark/invoice-score";
import { oracleExtraction } from "@/ai/benchmark/extraction-score";
import type { InvoiceExtractionOutput } from "@/ai/extraction/invoice-extraction";

const c = generateInvoiceCases(36).find((x) => x.quote)!;
const input = invoiceCaseContext(c).input;
const usage = { inputTokens: 2000, outputTokens: 1000 };

function fake(model: string, answer: (() => InvoiceExtractionOutput) | Error): InvoiceExtractor & { calls: number } {
  return {
    model,
    calls: 0,
    async extract() {
      this.calls++;
      if (answer instanceof Error) throw Object.assign(answer, { usage, latencyMs: 10 });
      return { output: answer(), usage, latencyMs: 10, attempts: 1 };
    },
  };
}
const good = () => oracleExtraction(c);
const invented = () => {
  const out = oracleExtraction(c);
  out.lineItems[0] = { ...out.lineItems[0], amount: "999.95", evidence: [{ source: "DOCUMENT", documentId: out.lineItems[0].documentId, quote: "Position CHF 999.95" }] };
  return out;
};

describe("tiered invoice extraction", () => {
  it("uses the low-cost model's answer when it passes every check, and asks nobody else", async () => {
    const haiku = fake("claude-haiku-5-5", good);
    const sonnet = fake("claude-sonnet-5-5", good);
    const r = await extractTiered(haiku, sonnet, input);
    expect(r).toMatchObject({ usedModel: "claude-haiku-5-5", fallbackReasons: [] });
    expect([haiku.calls, sonnet.calls]).toEqual([1, 0]);
    expect(r.costUsd).toBeCloseTo((2000 * 0.1 + 1000 * 0.5) / 1e6);
  });

  it("asks the stronger model when a position is not in the text, the call fails, or a total is not confirmed", async () => {
    const r1 = await extractTiered(fake("claude-haiku-5-5", invented), fake("claude-sonnet-5-5", good), input);
    expect(r1).toMatchObject({ usedModel: "claude-sonnet-5-5", fallbackReasons: ["position_not_in_text"] });
    expect(r1.calls.map((x) => x.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    const r2 = await extractTiered(fake("claude-haiku-5-5", new Error("answer is not valid JSON")), fake("claude-sonnet-5-5", good), input);
    expect(r2).toMatchObject({ usedModel: "claude-sonnet-5-5", fallbackReasons: ["call_failed"] });
    expect(r2.calls[0]).toMatchObject({ ok: false, error: "answer is not valid JSON" });
    const noTotals = () => {
      const out = oracleExtraction(c);
      out.documents = out.documents.map((d) => ({ ...d, invoice: { ...d.invoice, grossTotal: "" } }));
      return out;
    };
    expect((await extractTiered(fake("claude-haiku-5-5", noTotals), fake("claude-sonnet-5-5", good), input)).fallbackReasons).toEqual(["totals_not_confirmed"]);
  });

  it("keeps the first answer if the stronger model fails, and sends scans straight to the stronger model", async () => {
    const r = await extractTiered(fake("claude-haiku-5-5", invented), fake("claude-sonnet-5-5", new Error("Anthropic 529: overloaded")), input);
    expect(r.usedModel).toBe("claude-haiku-5-5");
    expect(r.result?.lineItems[0].verification).not.toBe("VERIFIED"); // the invented value stays unconfirmed and out of the audit
    const scan = { ...input, documents: input.documents.map((d) => ({ ...d, text: "", images: [{ mimeType: "image/png" as const, base64: "AAAA", page: 1 }] })) };
    const haiku = fake("claude-haiku-5-5", good);
    const r2 = await extractTiered(haiku, fake("claude-sonnet-5-5", good), scan);
    expect(r2.fallbackReasons).toEqual(["scan_or_photo"]);
    expect(haiku.calls).toBe(0);
  });
});
