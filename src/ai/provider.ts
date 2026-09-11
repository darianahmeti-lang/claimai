import { claimAnalysisOutputSchema, type ClaimAnalysisOutput } from "@/ai/schema";
import { config } from "@/lib/config";

export interface AnalyzeClaimInput {
  claim: {
    claimType: string;
    description: string;
    amountCents: number | null;
    currency: string;
    incidentDate: string;
    location: string | null;
  };
  documents: { documentId: string; text: string }[];
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  analyzeClaim(input: AnalyzeClaimInput): Promise<ClaimAnalysisOutput>;
}

export class AIOutputValidationError extends Error {
  constructor(public issues: unknown) {
    super("AI provider returned output that did not match the required schema.");
  }
}

/** Parses and validates raw provider JSON text against the strict output contract. */
export function parseAndValidateAiOutput(raw: string): ClaimAnalysisOutput {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AIOutputValidationError("Response was not valid JSON.");
  }
  const result = claimAnalysisOutputSchema.safeParse(json);
  if (!result.success) {
    throw new AIOutputValidationError(result.error.flatten());
  }
  return result.data;
}

export function truncateForAi(text: string): string {
  return text.length > config.AI_MAX_INPUT_CHARS ? text.slice(0, config.AI_MAX_INPUT_CHARS) + "\n[TRUNCATED]" : text;
}
