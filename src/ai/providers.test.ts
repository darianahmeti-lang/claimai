import { describe, it, expect, vi, afterEach } from "vitest";
import { OpenAIProvider } from "@/ai/openai-provider";
import { AnthropicProvider } from "@/ai/anthropic-provider";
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
  it("forces a single tool call with the analysis schema and sends the image as a base64 block", () => {
    const body = new AnthropicProvider("sk-ant-test", "claude-sonnet-5").buildBody(input);
    expect(body.tool_choice).toEqual({ type: "tool", name: "submit_claim_analysis" });
    expect(body.tools[0].input_schema).toBeTruthy();
    const parts = body.messages[0].content as { type: string; source?: { media_type: string; data: string } }[];
    expect(parts.find((p) => p.type === "image")?.source).toEqual({ type: "base64", media_type: "image/jpeg", data: "QUJD" });
  });

  it("reads the tool input and usage", async () => {
    const fetch = vi.fn().mockResolvedValue(
      respond(200, {
        stop_reason: "tool_use",
        content: [{ type: "tool_use", name: "submit_claim_analysis", input: answer }],
        usage: { input_tokens: 900, output_tokens: 700 },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const result = await new AnthropicProvider("sk-ant-test", "claude-sonnet-5").analyze(input);
    expect(result.usage).toEqual({ inputTokens: 900, outputTokens: 700 });
    expect(fetch.mock.calls[0][1].headers["x-api-key"]).toBe("sk-ant-test");
  });

  it("retries an overloaded API (529)", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(respond(529, { type: "error" }, { "retry-after": "0" }))
      .mockResolvedValueOnce(respond(200, { stop_reason: "tool_use", content: [{ type: "tool_use", name: "submit_claim_analysis", input: answer }] }));
    vi.stubGlobal("fetch", fetch);
    expect((await new AnthropicProvider("sk-ant-test", "claude-sonnet-5").analyze(input)).attempts).toBe(2);
  });

  it("fails clearly at the token limit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { stop_reason: "max_tokens", content: [] })));
    await expect(new AnthropicProvider("sk-ant-test", "claude-sonnet-5").analyze(input)).rejects.toBeInstanceOf(AIOutputTruncatedError);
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
