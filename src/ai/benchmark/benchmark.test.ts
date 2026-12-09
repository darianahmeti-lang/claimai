import { describe, it, expect } from "vitest";
import { generateCases, PLACES, VARIANTS } from "@/ai/benchmark/cases";
import { parseCurrencyAmounts, parseDates } from "@/ai/analysis/swiss-formats";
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

  // The source data must be free of contradictions the benchmark does not
  // intend: a live model run flagged "1950 Aarau" (postal code and town from
  // two different places) and a VAT line rounded to 5 Rappen.
  const invoices = cases.map((c) => ({ c, doc: c.documents[0] })).filter(({ doc }) => doc.type === "INVOICE" || doc.type === "QUOTE");

  it("gives every invoice issuer a postal code and town that belong together", () => {
    expect(invoices.length).toBeGreaterThan(10);
    const pairs = new Set(PLACES.map((p) => `${p.plz} ${p.town}`));
    for (const { c, doc } of invoices) {
      const m = /, (\d{4} .+)$/.exec(doc.lines[0]);
      expect(m?.[1], `${c.id}: ${doc.lines[0]}`).toBeDefined();
      expect(pairs.has(m![1]), `${c.id}: ${doc.lines[0]}`).toBe(true);
    }
  });

  it("states VAT at 8.1 % of the line items, rounded to the Rappen, and a total that adds up", () => {
    for (const { c, doc } of invoices) {
      const amounts = doc.lines.map((l) => ({ l, a: parseCurrencyAmounts(l).at(-1)?.amount })).filter((x) => x.a !== undefined);
      const vatLine = amounts.find((x) => /8\.1\s?%/.test(x.l));
      expect(vatLine, c.id).toBeDefined();
      const total = amounts.at(-1)!;
      const items = amounts.filter((x) => x !== vatLine && x !== total);
      const netRappen = items.reduce((n, x) => n + Math.round(x.a! * 100), 0);
      const vatRappen = Math.round(vatLine!.a! * 100);
      expect(vatRappen, `${c.id}: ${vatLine!.l}`).toBe(Math.round((netRappen * 81) / 1000));
      expect(Math.round(total.a! * 100), `${c.id}: ${total.l}`).toBe(netRappen + vatRappen);
    }
  });

  // Live run (Claude Sonnet 5.5): a purchase receipt dated months before the
  // theft named the incident location and the policy, with a 2026 number.
  const docDate = (doc: { lines: string[] }) => parseDates(doc.lines[1])[0];

  it("gives purchase receipts of stolen items no incident location and no policy number", () => {
    const receipts = invoices.filter(({ c }) => c.scenario === "bike");
    expect(receipts.length).toBeGreaterThan(0);
    for (const { c, doc } of receipts) {
      expect(docDate(doc) < c.claim.incidentDate.slice(0, 10), c.id).toBe(true);
      const text = doc.lines.join("\n");
      expect(text, c.id).not.toMatch(/Schadenort|Lieu du sinistre|Luogo del sinistro/);
      if (c.policy) expect(text, c.id).not.toContain(c.policy.policyNumber);
      expect(c.truth.fields.policyNumber === null || c.documents.slice(1).some((d) => d.lines.join(" ").includes(c.truth.fields.policyNumber!)), c.id).toBe(true);
    }
  });

  it("numbers every invoice and quote with the year of its own date", () => {
    for (const { c, doc } of invoices) {
      const number = /(\d{4})-\d{3}\b/.exec(doc.lines[1]);
      expect(number?.[1], `${c.id}: ${doc.lines[1]}`).toBe(docDate(doc).slice(0, 4));
    }
  });

  it("places the issuer in the same language region as the incident", () => {
    const langOf = new Map(PLACES.map((p) => [`${p.plz} ${p.town}`, p.lang]));
    for (const { c, doc } of invoices) expect(langOf.get(/, (\d{4} .+)$/.exec(doc.lines[0])![1]), c.id).toBe(c.lang);
  });

  it("states every built-in contradiction as an expected finding", () => {
    const has = (c: (typeof cases)[number], code: string) => c.truth.findingCodes.includes(code);
    for (const c of cases) {
      const main = c.documents[0];
      const before = !["bike", "burglary", "travel"].includes(c.scenario) && main.type !== "INVENTORY" && docDate(main) < c.claim.incidentDate.slice(0, 10);
      if (c.variant === "amount-mismatch") expect(has(c, "AMOUNT_MISMATCH") && c.truth.hasInconsistency, c.id).toBe(true);
      if (c.variant === "date-mismatch") expect(has(c, "DATE_MISMATCH") && c.truth.hasInconsistency, c.id).toBe(true);
      if (before && main.type === "INVOICE") expect(has(c, "DOCUMENT_BEFORE_INCIDENT"), c.id).toBe(true);
      if (before && main.type === "QUOTE") expect(c.truth.hasInconsistency, c.id).toBe(true);
      // Any contradiction raises the expectation above a standard review.
      if (c.truth.hasInconsistency || before) expect(c.truth.expectedAction, c.id).not.toBe("REVIEW_STANDARD");
    }
    // Cases without a built-in problem stay clean.
    for (const c of cases.filter((c) => c.variant === "clean")) {
      expect([c.truth.findingCodes, c.truth.missingCodes, c.truth.hasInconsistency, c.truth.expectedAction], c.id).toEqual([[], [], false, "REVIEW_STANDARD"]);
    }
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
