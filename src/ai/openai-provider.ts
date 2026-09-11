import { config } from "@/lib/config";
import { parseAndValidateAiOutput, truncateForAi, type AIProvider, type AnalyzeClaimInput } from "@/ai/provider";
import { SYSTEM_PROMPT, buildDeveloperPrompt, buildDocumentDataBlock, buildUserDataBlock, JSON_SCHEMA_DESCRIPTION } from "@/ai/prompts";
import type { ClaimAnalysisOutput } from "@/ai/schema";

/**
 * OpenAI-compatible provider. Never called from the browser — the API key
 * lives only in server environment variables (spec §11, §102).
 */
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  readonly model: string;

  constructor(private apiKey: string, model?: string) {
    this.model = model ?? config.AI_MODEL;
  }

  async analyzeClaim(input: AnalyzeClaimInput): Promise<ClaimAnalysisOutput> {
    const documents = input.documents
      .slice(0, config.AI_MAX_DOCUMENTS_PER_CLAIM)
      .map((d) => ({ documentId: d.documentId, text: truncateForAi(d.text) }));

    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "system", content: buildDeveloperPrompt(JSON_SCHEMA_DESCRIPTION) },
      { role: "user", content: buildUserDataBlock(input.claim) },
      { role: "user", content: buildDocumentDataBlock(documents) },
    ];

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        response_format: { type: "json_object" },
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      throw new Error(`OpenAI request failed with status ${res.status}`);
    }

    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("OpenAI response missing content.");

    return parseAndValidateAiOutput(content);
  }
}
