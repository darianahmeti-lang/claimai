import { describe, it, expect, vi, afterEach } from "vitest";
import { OpenAIProvider } from "@/ai/openai-provider";
import { AnthropicProvider, toAnthropicSchema } from "@/ai/anthropic-provider";
import { MODEL_ANALYSIS_JSON_SCHEMA } from "@/ai/analysis/schema";
import { mockAnalysis } from "@/ai/mock-provider";
import { AIOutputTruncatedError, AIProviderError, AIRefusalError, withRetries } from "@/ai/provider";
import type { PromptInput } from "@/ai/analysis/prompts";

/**
 * The real providers against a stubbed fetch: request shape (strict
 * schema, images, no storage), answer parsing, and which failures are
 * retried. No network access and no key are involved.
 */

const input: PromptInput = {
  claim: {
    claimType: "Haushalt",
    description: "Velo aus dem Keller gestohlen.",
    amountCents: 120000,
    currency: "CHF",
    incidentDate: "2026-04-02T00:00:00.000Z",
    location: "8004 Zürich",
  },
  policy: null,
  documents: [
    {
      documentId: "doc-1",
      filename: "foto.jpg",
      mimeType: "image/jpeg",
      text: "",
      images: [{ mimeType: "image/jpeg", base64: "QUJD", page: null }],
      truncated: false,
    },
  ],
};
const answer = mockAnalysis(input);

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

const openaiOk = (content: unknown, extra: Record<string, unknown> = {}) =>
  respond(200, {
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content), refusal: null }, ...extra }],
    usage: { prompt_tokens: 1200, completion_tokens: 800 },
  });

afterEach(() => vi.unstubAllGlobals());

describe("OpenAIProvider", () => {
  it("requests strict structured output with the image attached and storage off", () => {
    const body = new OpenAIProvider("sk-test", "gpt-4o-mini").buildBody(input);
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true, name: "claim_analysis" } });
    expect(body.store).toBe(false);
    expect(body.temperature).toBe(0);
    const parts = body.messages[1].content as { type: string; text?: string; image_url?: { url: string } }[];
    expect(parts.find((p) => p.type === "image_url")?.image_url?.url).toBe("data:image/jpeg;base64,QUJD");
    expect(parts.some((p) => p.text?.includes("document id=doc-1"))).toBe(true);
    // Claimant data only in the user message, inside the data blocks.
    expect(String(body.messages[0].content)).not.toContain("Velo");
  });

  it("omits temperature for models that only accept their default", () => {
    expect("temperature" in new OpenAIProvider("sk-test", "gpt-5-mini").buildBody(input)).toBe(false);
  });

  it("returns the validated analysis with token usage", async () => {
    const fetch = vi.fn().mockResolvedValue(openaiOk(answer));
    vi.stubGlobal("fetch", fetch);
    const result = await new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input);
    expect(result.analysis.extraction.incidentDate.value).toBe("2026-04-02");
    expect(result.usage).toEqual({ inputTokens: 1200, outputTokens: 800 });
    expect(result.attempts).toBe(1);
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer sk-test");
  });

  it("retries a rate limit and then succeeds", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(respond(429, { error: { message: "rate limited" } }, { "retry-after": "0" }))
      .mockResolvedValueOnce(openaiOk(answer));
    vi.stubGlobal("fetch", fetch);
    const result = await new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input);
    expect(result.attempts).toBe(2);
  });

  it("does not retry a request the provider rejects as invalid, and keeps the provider's message out of the error", async () => {
    const fetch = vi.fn().mockResolvedValue(respond(400, { error: { message: "your input: Velo aus dem Keller" } }));
    vi.stubGlobal("fetch", fetch);
    const err = await new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input).catch((e) => e);
    expect(err).toBeInstanceOf(AIProviderError);
    expect(err.message).toBe("OpenAI request failed with status 400");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("fails clearly when the answer was cut off at the token limit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { choices: [{ finish_reason: "length", message: { content: "{\"claimType\":" } }] })));
    await expect(new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input)).rejects.toBeInstanceOf(AIOutputTruncatedError);
  });

  it("reports a refusal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { choices: [{ finish_reason: "stop", message: { content: null, refusal: "no" } }] })));
    await expect(new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input)).rejects.toBeInstanceOf(AIRefusalError);
  });

  it("retries once when the answer breaks the schema", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(openaiOk({ claimType: "x" })).mockResolvedValueOnce(openaiOk(answer));
    vi.stubGlobal("fetch", fetch);
    const result = await new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input);
    expect(result.attempts).toBe(2);
  });
});

describe("AnthropicProvider", () => {
  const anthropicOk = (json: unknown, extra: Record<string, unknown> = {}) =>
    respond(200, {
      stop_reason: "end_turn",
      content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(json) }],
      ...extra,
    });

  it("asks for structured JSON output, no forced tool call, and sends the image as a base64 block", () => {
    const body = new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5", undefined, undefined).buildBody(input);
    // Claude Sonnet 5.5 and Opus 5.5 reject tool_choice "tool"/"any" with a 400.
    expect(body).not.toHaveProperty("tool_choice");
    expect(body).not.toHaveProperty("tools");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.output_config).not.toHaveProperty("effort");
    const parts = body.messages[0].content as { type: string; source?: { media_type: string; data: string } }[];
    expect(parts.find((p) => p.type === "image")?.source).toEqual({ type: "base64", media_type: "image/jpeg", data: "QUJD" });
  });

  it("writes nullable fields as anyOf and requires closed objects throughout", () => {
    const schema = new AnthropicProvider("sk-ant-test", "claude-opus-5-5", undefined, undefined).buildBody(input).output_config.format.schema;
    const text = JSON.stringify(schema);
    expect(text).not.toMatch(/"type":\[/);
    expect(text).not.toMatch(/"(minimum|maximum|minLength|maxLength)"/);
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      const obj = node as Record<string, unknown>;
      if (obj.type === "object") expect(obj.additionalProperties).toBe(false);
      Object.values(obj).forEach(walk);
    };
    walk(schema);
    const evidence = (schema as { properties: { lineItems: { items: { properties: Record<string, unknown> } } } }).properties.lineItems.items.properties;
    expect(evidence.documentId).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
  });

  it("stays within Anthropic's limit of 16 union-typed parameters (live API returned 400 at 25)", () => {
    const schema = new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5", undefined, undefined).buildBody(input).output_config.format
      .schema as Record<string, unknown>;
    // Each definition under $defs is compiled once, wherever it is referenced.
    const unions = (node: unknown): number => {
      if (Array.isArray(node)) return node.reduce((n: number, x) => n + unions(x), 0);
      if (!node || typeof node !== "object") return 0;
      const obj = node as Record<string, unknown>;
      return (obj.anyOf || Array.isArray(obj.type) ? 1 : 0) + Object.values(obj).reduce((n: number, x) => n + unions(x), 0);
    };
    expect(unions(schema)).toBeLessThanOrEqual(16);
    // Without the shared definitions the same schema has 25 and is refused.
    expect(unions(toAnthropicSchema(MODEL_ANALYSIS_JSON_SCHEMA))).toBeGreaterThan(16);
  });

  it("describes exactly the same answer shape after moving repeated parts to $defs", () => {
    const schema = new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5", undefined, undefined).buildBody(input).output_config.format
      .schema as { $defs?: Record<string, unknown> };
    const defs = schema.$defs ?? {};
    expect(Object.keys(defs).length).toBeGreaterThan(0);
    const inline = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(inline);
      if (!node || typeof node !== "object") return node;
      const obj = node as Record<string, unknown>;
      if (typeof obj.$ref === "string") return inline(defs[obj.$ref.replace("#/$defs/", "")]);
      return Object.fromEntries(Object.entries(obj).filter(([k]) => k !== "$defs").map(([k, v]) => [k, inline(v)]));
    };
    expect(inline(schema)).toEqual(toAnthropicSchema(MODEL_ANALYSIS_JSON_SCHEMA));
  });

  // Anthropic compiles the schema into a grammar with a size limit the API does
  // not publish: a schema with unit, vatRate, issuerUid and iban as model fields
  // was refused ("compiled grammar is too large") on 9.12.2026; this shape was
  // accepted. Adding model fields needs a live check (one request, max_tokens 50).
  it("keeps the model schema at the shape verified against the live API", () => {
    const s = MODEL_ANALYSIS_JSON_SCHEMA.properties;
    expect(Object.keys(s.lineItems.items.properties)).toEqual(["description", "amount", "currency", "documentId", "evidence", "quantity", "unitPrice"]);
    expect(Object.keys(s.documents.items.properties.invoice.properties)).toEqual(["number", "netTotal", "vatRate", "vatAmount", "grossTotal"]);
    expect(Object.keys(s.extraction.properties)).toHaveLength(10);
  });

  it("sends AI_EFFORT as the effort level when set", () => {
    const body = new AnthropicProvider("sk-ant-test", "claude-opus-5-5", undefined, "low").buildBody(input);
    expect(body.output_config.effort).toBe("low");
  });

  it("reads the JSON answer after the thinking block, and the usage", async () => {
    const fetch = vi.fn().mockResolvedValue(anthropicOk(answer, { usage: { input_tokens: 900, output_tokens: 700 } }));
    vi.stubGlobal("fetch", fetch);
    const result = await new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5").analyze(input);
    expect(result.analysis.recommendation.action).toBe(answer.recommendation.action);
    expect(result.usage).toEqual({ inputTokens: 900, outputTokens: 700 });
    expect(fetch.mock.calls[0][1].headers["x-api-key"]).toBe("sk-ant-test");
  });

  it("retries when the answer is not JSON", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(respond(200, { stop_reason: "end_turn", content: [{ type: "text", text: "Hier ist die Analyse:" }] }))
      .mockResolvedValueOnce(anthropicOk(answer));
    vi.stubGlobal("fetch", fetch);
    expect((await new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5").analyze(input)).attempts).toBe(2);
  });

  it("retries when the JSON breaks the schema", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(anthropicOk({ claimType: "x" })).mockResolvedValueOnce(anthropicOk(answer));
    vi.stubGlobal("fetch", fetch);
    expect((await new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5").analyze(input)).attempts).toBe(2);
  });

  it("retries an overloaded API (529)", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(respond(529, { type: "error" }, { "retry-after": "0" }))
      .mockResolvedValueOnce(anthropicOk(answer));
    vi.stubGlobal("fetch", fetch);
    expect((await new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5").analyze(input)).attempts).toBe(2);
  });

  it("fails clearly at the token limit and on a refusal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { stop_reason: "max_tokens", content: [] })));
    await expect(new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5").analyze(input)).rejects.toBeInstanceOf(AIOutputTruncatedError);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { stop_reason: "refusal", content: [] })));
    await expect(new AnthropicProvider("sk-ant-test", "claude-sonnet-5-5").analyze(input)).rejects.toBeInstanceOf(AIRefusalError);
  });
});

describe("withRetries", () => {
  it("gives up after the configured number of retries", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const fn = vi.fn().mockRejectedValue(new AIProviderError("503", 503, true));
    await expect(withRetries(fn, { maxRetries: 2, provider: "t", model: "m", sleep })).rejects.toBeInstanceOf(AIProviderError);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("treats timeouts and network errors as retryable", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error("timed out"), { name: "TimeoutError" }))
        .mockResolvedValueOnce(openaiOk(answer)),
    );
    expect((await new OpenAIProvider("sk-test", "gpt-4o-mini").analyze(input)).attempts).toBe(2);
  });
});
