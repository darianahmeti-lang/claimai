import { config } from "@/lib/config";
import { parseAndValidateAiOutput, truncateForAi, type AIProvider, type AnalyzeClaimInput } from "@/ai/provider";
import { SYSTEM_PROMPT, buildDeveloperPrompt, buildDocumentDataBlock, buildUserDataBlock, JSON_SCHEMA_DESCRIPTION } from "@/ai/prompts";
import type { ClaimAnalysisOutput } from "@/ai/schema";

/** Anthropic Claude provider (server-side only; spec §11, §102). */
export class AnthropicProvider implements AIProvider {
  readonly name = "anthropic";
  readonly model: string;

  constructor(private apiKey: string, model?: string) {
    this.model = model ?? config.AI_MODEL;
  }

  async analyzeClaim(input: AnalyzeClaimInput): Promise<ClaimAnalysisOutput> {
    const documents = input.documents
      .slice(0, config.AI_MAX_DOCUMENTS_PER_CLAIM)
      .map((d) => ({ documentId: d.documentId, text: truncateForAi(d.text) }));

    const userContent = [
      buildDeveloperPrompt(JSON_SCHEMA_DESCRIPTION),
      buildUserDataBlock(input.claim),
      buildDocumentDataBlock(documents),
      "Respond with ONLY the JSON object, no prose, no markdown fences.",
    ].join("\n\n");

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 2000,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userContent }],
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      throw new Error(`Anthropic request failed with status ${res.status}`);
    }

    const data = (await res.json()) as { content: { type: string; text?: string }[] };
    const text = data.content?.find((c) => c.type === "text")?.text;
    if (!text) throw new Error("Anthropic response missing text content.");

    return parseAndValidateAiOutput(text);
  }
}
