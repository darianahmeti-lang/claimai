import { describe, it, expect } from "vitest";
import { validateModelOutput, parseJsonText, AIOutputValidationError } from "@/ai/provider";
import { MockAIProvider, DEMO_SIMULATION_NOTICE } from "@/ai/mock-provider";
import { runClaimAnalysis } from "@/ai/analysis/pipeline";
import type { CheckContext } from "@/ai/analysis/checks";
import type { PromptInput } from "@/ai/analysis/prompts";

function ctx(input: PromptInput): CheckContext {
  return {
    input,
    reportedAt: new Date("2026-03-20T00:00:00Z"),
    now: new Date("2026-03-20T00:00:00Z"),
    policy: null,
    duplicatesInOtherClaims: [],
    duplicatesWithinClaim: [],
    skippedDocuments: [],
  };
}

const baseClaim = {
  claimType: "Haushalt",
  description: "Wasserschaden in der Küche durch geplatzten Schlauch der Spülmaschine.",
  amountCents: null as number | null,
  currency: "CHF",
  incidentDate: "2026-03-12T00:00:00.000Z",
  location: null as string | null,
};

describe("AI output validation (schema hardening)", () => {
  it("rejects non-JSON provider output", () => {
    expect(() => parseJsonText("not json at all")).toThrow(AIOutputValidationError);
  });

  it("accepts JSON inside a Markdown fence", () => {
    expect(parseJsonText('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("rejects JSON that does not match the required schema", () => {
    expect(() => validateModelOutput({ hello: "world" })).toThrow(AIOutputValidationError);
  });

  it("rejects a recommendation outside the allowed next steps — there is no approve or reject", async () => {
    const valid = (await new MockAIProvider().analyze({ claim: baseClaim, policy: null, documents: [] })).analysis;
    for (const action of ["APPROVE_CANDIDATE", "LIKELY_REJECT_CANDIDATE", "APPROVE", "DELETE_ALL_CLAIMS"]) {
      expect(() => validateModelOutput({ ...valid, recommendation: { action, rationale: "x" } })).toThrow(AIOutputValidationError);
    }
  });

  it("rejects extra fields smuggled into the answer", async () => {
    const valid = (await new MockAIProvider().analyze({ claim: baseClaim, policy: null, documents: [] })).analysis;
    expect(validateModelOutput(valid)).toBeTruthy();
    expect(() => validateModelOutput({ ...valid, decision: "APPROVED" })).not.toThrow(); // zod strips unknown keys…
    expect("decision" in validateModelOutput({ ...valid, decision: "APPROVED" })).toBe(false); // …so they never reach storage
  });
});

describe("MockAIProvider (demo simulation)", () => {
  it("asks for more information when location, amount and documents are missing", async () => {
    const { analysis } = await runClaimAnalysis(new MockAIProvider(), ctx({ claim: baseClaim, policy: null, documents: [] }));
    expect(analysis.recommendation.action).toBe("REQUEST_MORE_INFORMATION");
    expect(analysis.missingInformation.map((m) => m.code)).toEqual(
      expect.arrayContaining(["MISSING_LOCATION", "MISSING_AMOUNT", "MISSING_DOCUMENTS"]),
    );
  });

  it("marks every result as a demo simulation, not as model output", async () => {
    const { analysis } = await runClaimAnalysis(new MockAIProvider(), ctx({ claim: baseClaim, policy: null, documents: [] }));
    expect(analysis.summary).toContain(DEMO_SIMULATION_NOTICE);
    expect(analysis.recommendation.rationale).toContain(DEMO_SIMULATION_NOTICE);
    expect(analysis.draftResponse).toContain(DEMO_SIMULATION_NOTICE);
  });

  it("extracts Swiss-formatted values from documents and quotes them verbatim", async () => {
    const input: PromptInput = {
      claim: { ...baseClaim, amountCents: null },
      policy: null,
      documents: [
        {
          documentId: "doc-1",
          filename: "rechnung.pdf",
          mimeType: "application/pdf",
          images: [],
          truncated: false,
          text: [
            "Sanitär Muster AG",
            "Rechnung Nr. 2026-118 vom 18.03.2026",
            "Schadenort: Bahnhofstrasse 12, 8400 Winterthur (ZH)",
            "Ersatz Zulaufschlauch CHF 85.00",
            "Arbeit Monteur 2.5 h CHF 287.50",
            "MWST 8.1% CHF 30.20",
            "Total CHF 1’402.70",
          ].join("\n"),
        },
      ],
    };
    const { analysis } = await runClaimAnalysis(new MockAIProvider(), ctx(input));
    expect(analysis.extraction.claimedAmount).toMatchObject({ amount: "1402.70", currency: "CHF", verification: "VERIFIED" });
    expect(analysis.extraction.postalCode).toMatchObject({ value: "8400", verification: "VERIFIED" });
    expect(analysis.extraction.municipality).toMatchObject({ value: "Winterthur", verification: "VERIFIED" });
    expect(analysis.extraction.canton).toMatchObject({ value: "ZH", verification: "VERIFIED" });
    expect(analysis.documents[0]).toMatchObject({ documentType: "INVOICE", documentDate: "2026-03-18", filename: "rechnung.pdf" });
    expect(analysis.lineItems.map((l) => l.amount)).toEqual(["85.00", "287.50"]);
    expect(analysis.quality.unverifiedOrMismatched).toBe(0);
  });
});
