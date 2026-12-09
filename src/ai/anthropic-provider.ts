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

export type AnthropicEffort = "low" | "medium" | "high" | "xhigh" | "max";

interface MessagesResponse {
  stop_reason?: string;
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * The shared schema writes "nullable" as a type union (`["string", "null"]`),
 * which OpenAI's strict mode wants. Anthropic's structured outputs document
 * `anyOf` for this, so the union is rewritten to the equivalent `anyOf` here;
 * everything else is passed through unchanged.
 */
export function toAnthropicSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toAnthropicSchema);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) out[key] = toAnthropicSchema(value);
  if (Array.isArray(out.type)) {
    const { type, ...rest } = out;
    return { ...rest, anyOf: (type as string[]).map((t) => ({ type: t })) };
  }
  return out;
}

/**
 * Anthropic compiles the schema into a grammar and refuses schemas with more
 * than 16 union-typed (nullable) parameters. The analysis schema repeats the
 * same sub-schemas (evidence, extracted field) many times, so each repeated
 * object schema is defined once under `$defs` and referenced with `$ref`.
 * The shape the model must produce is unchanged.
 */
export function hoistRepeatedSchemas(schema: Record<string, unknown>): Record<string, unknown> {
  const counts = new Map<string, number>();
  const count = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(count);
    if (!n || typeof n !== "object") return;
    const obj = n as Record<string, unknown>;
    if (obj.type === "object") counts.set(JSON.stringify(obj), (counts.get(JSON.stringify(obj)) ?? 0) + 1);
    Object.values(obj).forEach(count);
  };
  count(schema);
  const defs: Record<string, unknown> = {};
  const names = new Map<string, string>();
  const rewrite = (n: unknown, isRoot = false): unknown => {
    if (Array.isArray(n)) return n.map((x) => rewrite(x));
    if (!n || typeof n !== "object") return n;
    const key = JSON.stringify(n);
    const out = Object.fromEntries(Object.entries(n).map(([k, v]) => [k, rewrite(v)]));
    if (!isRoot && (counts.get(key) ?? 0) > 1) {
      let name = names.get(key);
      if (!name) {
        name = `shared${names.size + 1}`;
        names.set(key, name);
        defs[name] = out;
      }
      return { $ref: `#/$defs/${name}` };
    }
    return out;
  };
  const root = rewrite(schema, true) as Record<string, unknown>;
  return names.size ? { ...root, $defs: defs } : root;
}

const ANTHROPIC_ANALYSIS_SCHEMA = hoistRepeatedSchemas(toAnthropicSchema(MODEL_ANALYSIS_JSON_SCHEMA) as Record<string, unknown>);

/**
 * Anthropic Messages API with structured outputs: the answer is constrained
 * to the analysis JSON schema (`output_config.format`) and arrives as a JSON
 * text block, which zod validates like any other provider's answer. This
 * works on the current models (Claude Sonnet 5.5, Opus 5.5), which reject a
 * forced tool call, as well as on Claude Sonnet 5. Images go along as base64
 * image blocks, each after a text label naming its document.
 *
 * Thinking is left at the model's default; its tokens count towards
 * AI_MAX_OUTPUT_TOKENS. AI_EFFORT, when set, is sent as the effort level.
 */
export class AnthropicProvider implements AIProvider {
  readonly name = "anthropic";
  readonly model: string;
  readonly acceptsImages = true;

  constructor(
    private apiKey: string,
    model?: string,
    private endpoint = ENDPOINT,
    private effort: AnthropicEffort | undefined = config.AI_EFFORT,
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
    content.push({ type: "text", text: "Answer with the complete analysis as one JSON object that follows the response schema." });
    return {
      model: this.model,
      max_tokens: config.AI_MAX_OUTPUT_TOKENS,
      system: req.system,
      output_config: {
        format: { type: "json_schema", schema: ANTHROPIC_ANALYSIS_SCHEMA },
        ...(this.effort ? { effort: this.effort } : {}),
      },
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
        // Thinking blocks come first; the answer is the text block(s).
        const text = (data.content ?? [])
          .filter((c) => c.type === "text" && typeof c.text === "string")
          .map((c) => c.text)
          .join("");
        if (!text.trim()) throw new AIOutputValidationError("Response did not contain the analysis.");
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new AIOutputValidationError("Response was not valid JSON.");
        }
        return {
          analysis: validateModelOutput(parsed),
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
