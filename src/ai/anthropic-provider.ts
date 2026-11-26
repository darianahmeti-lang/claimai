import { config } from "@/lib/config";
import { MODEL_ANALYSIS_JSON_SCHEMA } from "@/ai/analysis/schema";
import {
  AIOutputTruncatedError,
  AIOutputValidationError,
  AIRefusalError,
  buildProviderRequest,
  logCompletedRequest,
  postJson,
  validateModelOutput,
  withRetries,
  type AIProvider,
  type AnalyzeInput,
  type ProviderResult,
} from "@/ai/provider";

const ENDPOINT = "https://api.anthropic.com/v1/messages";
const TOOL_NAME = "submit_claim_analysis";

interface MessagesResponse {
  stop_reason?: string;
  content?: { type: string; name?: string; input?: unknown; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * Anthropic Messages API. The answer is requested as a single forced call
 * of a tool whose input schema is MODEL_ANALYSIS_JSON_SCHEMA, so it arrives
 * as a JSON object rather than as prose; zod validates it like any other
 * provider's answer. Images go along as base64 image blocks, each after a
 * text label naming its document.
 */
export class AnthropicProvider implements AIProvider {
  readonly name = "anthropic";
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
      content.push({ type: "image", source: { type: "base64", media_type: img.mimeType, data: img.base64 } });
    }
    content.push({ type: "text", text: `Submit the analysis by calling the ${TOOL_NAME} tool.` });
    return {
      model: this.model,
      max_tokens: config.AI_MAX_OUTPUT_TOKENS,
      system: req.system,
      tools: [
        {
          name: TOOL_NAME,
          description: "Submit the structured claim analysis. Call exactly once with the complete analysis.",
          input_schema: MODEL_ANALYSIS_JSON_SCHEMA,
        },
      ],
      tool_choice: { type: "tool", name: TOOL_NAME },
      messages: [{ role: "user", content }],
    };
  }

  async analyze(input: AnalyzeInput): Promise<ProviderResult> {
    const started = Date.now();
    const body = this.buildBody(input);
    const images = input.documents.reduce((n, d) => n + d.images.length, 0);

    const { value, attempts } = await withRetries(
      async () => {
        const data = (await postJson(this.endpoint, {
          headers: { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
          body,
          timeoutMs: config.AI_TIMEOUT_MS,
          providerName: "Anthropic",
        })) as MessagesResponse;
        if (data.stop_reason === "max_tokens") throw new AIOutputTruncatedError();
        if (data.stop_reason === "refusal") throw new AIRefusalError();
        const call = data.content?.find((c) => c.type === "tool_use" && c.name === TOOL_NAME);
        if (!call || typeof call.input !== "object" || call.input === null) {
          throw new AIOutputValidationError("Response did not contain the analysis tool call.");
        }
        return {
          analysis: validateModelOutput(call.input),
          usage: { inputTokens: data.usage?.input_tokens ?? null, outputTokens: data.usage?.output_tokens ?? null },
        };
      },
      { maxRetries: config.AI_MAX_RETRIES, provider: this.name, model: this.model },
    );

    const latencyMs = Date.now() - started;
    logCompletedRequest({ provider: this.name, model: this.model, attempts, latencyMs, usage: value.usage, images });
    return { ...value, attempts, latencyMs };
  }
}
