/**
 * Shape of AI runs stored before claim analysis v2 (prompt
 * "claim-analysis-v1"). Nothing produces it any more; it is kept so the
 * claim detail page can still show those runs, clearly marked as the old
 * format. New runs use src/ai/analysis/schema.ts.
 */
export interface LegacyClaimAnalysisV1 {
  claimType: string;
  extractedFields: Record<string, string | number | null>;
  missingInformation: string[];
  inconsistencies: string[];
  flags: string[];
  modelAssessmentScore: number;
  summary: string;
  recommendedNextAction: "APPROVE_CANDIDATE" | "REQUEST_MORE_INFORMATION" | "ESCALATE_MANUAL_REVIEW" | "LIKELY_REJECT_CANDIDATE";
  draftResponse: string;
  reasoningSummary: string;
}

export const LEGACY_PROMPT_VERSION = "claim-analysis-v1";
