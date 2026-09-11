import { z } from "zod";

/**
 * Structured AI output contract (spec §11). The AI layer must never return
 * free text that business logic consumes directly — every response is
 * validated against this schema before it is stored or shown to a user.
 *
 * `modelAssessmentScore` is deliberately not called a "probability" or
 * "confidence" in the strict statistical sense (spec §11, §155-156): most
 * providers do not emit a calibrated probability, so we label it as an
 * internal, provider-reported assessment score only.
 */
export const claimAnalysisOutputSchema = z.object({
  claimType: z.string(),
  extractedFields: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  missingInformation: z.array(z.string()),
  inconsistencies: z.array(z.string()),
  flags: z.array(z.string()),
  modelAssessmentScore: z.number().min(0).max(1),
  summary: z.string(),
  recommendedNextAction: z.enum([
    "APPROVE_CANDIDATE",
    "REQUEST_MORE_INFORMATION",
    "ESCALATE_MANUAL_REVIEW",
    "LIKELY_REJECT_CANDIDATE",
  ]),
  draftResponse: z.string(),
  reasoningSummary: z.string(), // concise rationale only — never raw chain-of-thought (spec §156)
});

export type ClaimAnalysisOutput = z.infer<typeof claimAnalysisOutputSchema>;

export const PROMPT_VERSION = "claim-analysis-v1";
