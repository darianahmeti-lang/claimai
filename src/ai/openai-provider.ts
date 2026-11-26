import { config } from "@/lib/config";
import { MODEL_ANALYSIS_JSON_SCHEMA } from "@/ai/analysis/schema";
import {
  AIOutputTruncatedError,
  AIOutputValidationError,
  AIRefusalError,
  buildProviderRequest,
  logCompletedRequest,
  parseJsonText,
  postJson,
  validateModelOutput,
  withRetries,
  type AIProvider,
  type AnalyzeInput,
  type ProviderResult,
} from "@/ai/provider";

const ENDPOINT = "https://api.openai.com/v1/chat/completions";

interface ChatCompletion {
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * OpenAI Chat Completions with Structured Outputs: the answer is
 * constrained to MODEL_ANALYSIS_JSON_SCHEMA in strict mode, and validated
 * again with zod. Photos and rendered pages go along as image parts, each
 * preceded by a label naming its document. `store: false` keeps the
 * request out of OpenAI's stored completions; whether the organisation has
 * zero data retention is a contract matter (docs/AI.md).
 */
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  readonly model: string;
  readonly acceptsImages = true;

  constructor(
    private apiKey: string,
    model?: string,
    private endpoint = ENDPOINT,
  ) {
    this.model = model ?? config.AI_MODEL;
  }

  /** Request body, exposed for tests. */
  buildBody(input: AnalyzeInput) {
    const req = buildProviderRequest(input);
    const content: Record<string, unknown>[] = [{ type: "text", text: req.text }];
    for (const img of req.images) {
      content.push({ type: "text", text: img.label });
      content.push({ type: "image_url", image_url: { url: `data:${img.mimeType};base64,${img.base64}`, detail: "high" } });
    }
    return {
      model: this.model,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "claim_analysis", strict: true, schema: MODEL_ANALYSIS_JSON_SCHEMA },
      },
      max_completion_tokens: config.AI_MAX_OUTPUT_TOKENS,
      store: false,
      // Reasoning models only accept their default temperature.
      ...(/^gpt-4/.test(this.model) ? { temperature: 0 } : {}),
    };
  }

  async analyze(input: AnalyzeInput): Promise<ProviderResult> {
    const started = Date.now();
    const body = this.buildBody(input);
    const images = input.documents.reduce((n, d) => n + d.images.length, 0);

    const { value, attempts } = await withRetries(
      async () => {
        const data = (await postJson(this.endpoint, {
          headers: { Authorization: `Bearer ${this.apiKey}` },
          body,
          timeoutMs: config.AI_TIMEOUT_MS,
          providerName: "OpenAI",
        })) as ChatCompletion;
        const choice = data.choices?.[0];
        if (choice?.message?.refusal) throw new AIRefusalError();
        if (choice?.finish_reason === "length") throw new AIOutputTruncatedError();
        const content = choice?.message?.content;
        if (!content) throw new AIOutputValidationError("Response had no content.");
        return {
          analysis: validateModelOutput(parseJsonText(content)),
          usage: { inputTokens: data.usage?.prompt_tokens ?? null, outputTokens: data.usage?.completion_tokens ?? null },
        };
      },
      { maxRetries: config.AI_MAX_RETRIES, provider: this.name, model: this.model },
    );

    const latencyMs = Date.now() - started;
    logCompletedRequest({ provider: this.name, model: this.model, attempts, latencyMs, usage: value.usage, images });
    return { ...value, attempts, latencyMs };
  }
}
