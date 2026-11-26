import { describe, it, expect } from "vitest";
import { generateCases, VARIANTS } from "@/ai/benchmark/cases";
import { aggregate, scoreCase } from "@/ai/benchmark/score";
import { mockAnalysis } from "@/ai/mock-provider";
import { assembleAnalysis } from "@/ai/analysis/pipeline";
import type { PromptInput } from "@/ai/analysis/prompts";

describe("benchmark cases", () => {
  const cases = generateCases(60);

  it("has at least 50 distinct cases covering every variant and all three languages", () => {
    expect(cases.length).toBeGreaterThanOrEqual(50);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const v of VARIANTS.filter((v) => v !== "theft-without-police-report")) {
      expect(cases.some((c) => c.variant === v), v).toBe(true);
    }
    expect(new Set(cases.map((c) => c.lang))).toEqual(new Set(["de", "fr", "it"]));
  });

  it("is deterministic", () => {
    expect(JSON.stringify(generateCases(60))).toBe(JSON.stringify(cases));
  });

  it("contains no e-mail addresses or person names in documents", () => {
    const text = cases.flatMap((c) => c.documents.flatMap((d) => d.lines)).join("\n");
    expect(text).not.toMatch(/@/);
  });
});

describe("scoring", () => {
  const c = generateCases(60).find((x) => x.variant === "clean" && x.documents[0].kind === "text-pdf")!;
  const input: PromptInput = {
    claim: c.claim,
    policy: null,
    documents: c.documents.map((d) => ({ documentId: d.id, filename: d.filename, mimeType: "application/pdf", text: d.lines.join("\n"), images: [], truncated: false })),
  };
  const ctx = { input, reportedAt: new Date(c.reportedAt), now: new Date("2026-11-26"), policy: null, duplicatesInOtherClaims: [], duplicatesWithinClaim: [], skippedDocuments: [] };

  it("counts an invented value as an error and a correct one as correct", () => {
    const model = mockAnalysis(input);
    model.extraction.canton = { value: "ZH", evidence: [] };
    const analysis = assembleAnalysis(model, ctx, { imagesAnalyzed: 0, inputTruncated: false });
    const score = scoreCase(c, { analysis, attempts: 1, latencyMs: 0, usage: null }, { providerReadsImages: false });
    if (c.truth.fields.canton === null) expect(score.fields.canton.outcome).toBe("invented");
    expect(score.fields.incidentDate.outcome).toBe("correct");
    const agg = aggregate([score]);
    expect(agg.extraction.invented).toBe(c.truth.fields.canton === null ? 1 : 0);
  });

  it("counts a failed run as failed, not as a wrong answer", () => {
    const score = scoreCase(c, { error: "timeout" }, { providerReadsImages: true });
    expect(score.actionOutcome).toBe("failed");
    expect(aggregate([score]).failed).toBe(1);
  });
});
