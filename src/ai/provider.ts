import { modelAnalysisSchema, type ModelAnalysis } from "@/ai/analysis/schema";
import { SYSTEM_PROMPT_V2, buildDataPrompt, newBoundary, type PromptInput } from "@/ai/analysis/prompts";
import { config } from "@/lib/config";
import { logger } from "@/lib/logger";

/**
 * Provider abstraction for claim analysis v2.
 *
 * A provider turns the prepared claim (form fields, policy master data,
 * document texts and images) into a `ModelAnalysis` that has already passed
 * the zod schema. Everything after that — checking quotes against the
 * sources, rule checks, guardrails, the final recommendation — happens in
 * src/ai/analysis/pipeline.ts and is the same for every provider.
 *
 * Requests go to the provider's HTTP API from the server only; the key is
 * never sent to a browser. Nothing a claimant wrote is ever logged: log
 * lines carry provider, model, attempt, HTTP status, latency and token
 * counts only.
 */

export type AnalyzeInput = PromptInput;

export interface ProviderUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface ProviderResult {
  analysis: ModelAnalysis;
  usage: ProviderUsage | null;
  /** Attempts made, including the successful one. */
  attempts: number;
  latencyMs: number;
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  /** Whether photos and rendered pages are sent to the model. */
  readonly acceptsImages: boolean;
  analyze(input: AnalyzeInput): Promise<ProviderResult>;
}

/** The model's answer did not match the output contract. */
export class AIOutputValidationError extends Error {
  readonly retryable = true;
  constructor(public issues: unknown) {
    super("AI provider returned output that did not match the required schema.");
  }
}

/** HTTP or network failure talking to the provider. */
export class AIProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

/** The answer hit the output token limit; the JSON is incomplete. */
export class AIOutputTruncatedError extends Error {
  readonly retryable = false;
  constructor() {
    super("AI provider stopped at the output token limit (AI_MAX_OUTPUT_TOKENS); the answer is incomplete.");
  }
}

/** The model declined to answer. */
export class AIRefusalError extends Error {
  readonly retryable = false;
  constructor() {
    super("AI provider declined to analyse this claim.");
  }
}

export function validateModelOutput(json: unknown): ModelAnalysis {
  const result = modelAnalysisSchema.safeParse(json);
  if (!result.success) throw new AIOutputValidationError(result.error.flatten());
  return result.data;
}

/** Parses JSON returned as text, tolerating a surrounding Markdown fence. */
export function parseJsonText(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  try {
    return JSON.parse(fenced ? fenced[1] : trimmed);
  } catch {
    throw new AIOutputValidationError("Response was not valid JSON.");
  }
}

export function truncateForAi(text: string, max = config.AI_MAX_INPUT_CHARS): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

/** The request every real provider sends, built once per run with a fresh boundary. */
export function buildProviderRequest(input: AnalyzeInput) {
  const boundary = newBoundary();
  const images = input.documents.flatMap((d) =>
    d.images.map((img) => ({
      ...img,
      label: `Image of document id=${d.documentId}${img.page ? ` page=${img.page}` : ""} (untrusted data, boundary ${boundary})`,
    })),
  );
  return { system: SYSTEM_PROMPT_V2, text: buildDataPrompt(input, boundary), images, boundary };
}

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUS.has(status);
}

export function parseRetryAfter(headers: Headers): number | null {
  const ms = headers.get("retry-after-ms");
  if (ms && /^\d+(\.\d+)?$/.test(ms)) return Math.min(Number(ms), 30_000);
  const value = headers.get("retry-after");
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.min(Number(value) * 1000, 30_000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.min(date - Date.now(), 30_000));
}

function isRetryable(err: unknown): boolean {
  if (err instanceof AIProviderError) return err.retryable;
  if (err instanceof AIOutputValidationError) return true;
  if (err instanceof AIOutputTruncatedError || err instanceof AIRefusalError) return false;
  return false;
}

export interface RetryOptions {
  maxRetries: number;
  provider: string;
  model: string;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Runs `fn` until it succeeds or fails with a non-retryable error. Retries
 * rate limits, provider overload/5xx, timeouts, network errors and — once
 * the answer arrived but broke the schema — a fresh attempt, with
 * exponential backoff plus jitter, honouring Retry-After.
 */
export async function withRetries<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<{ value: T; attempts: number }> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const base = opts.baseDelayMs ?? 1000;
  for (let attempt = 1; ; attempt++) {
    try {
      return { value: await fn(attempt), attempts: attempt };
    } catch (err) {
      if (attempt > opts.maxRetries || !isRetryable(err)) throw err;
      const hinted = err instanceof AIProviderError ? err.retryAfterMs : null;
      const delay = hinted ?? Math.min(base * 2 ** (attempt - 1), 20_000) + Math.floor(Math.random() * 250);
      logger.warn("ai.request.retry", {
        provider: opts.provider,
        model: opts.model,
        attempt,
        status: err instanceof AIProviderError ? err.status : null,
        reason: err instanceof Error ? err.constructor.name : "unknown",
        delayMs: delay,
      });
      await sleep(delay);
    }
  }
}

/**
 * POSTs JSON with a per-attempt timeout and turns every failure into an
 * AIProviderError that says whether a retry can help. The provider's error
 * body is not included in the message: it can echo parts of the request.
 */
export async function postJson(
  url: string,
  init: { headers: Record<string, string>; body: unknown; timeoutMs: number; providerName: string },
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...init.headers },
      body: JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new AIProviderError(`${init.providerName} request timed out after ${init.timeoutMs} ms`, null, true);
    }
    throw new AIProviderError(`${init.providerName} request failed (network error)`, null, true);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new AIProviderError(
      `${init.providerName} request failed with status ${res.status}`,
      res.status,
      isRetryableStatus(res.status),
      parseRetryAfter(res.headers),
    );
  }
  try {
    return await res.json();
  } catch {
    throw new AIProviderError(`${init.providerName} returned a body that is not JSON`, res.status, true);
  }
}

export function logCompletedRequest(fields: {
  provider: string;
  model: string;
  attempts: number;
  latencyMs: number;
  usage: ProviderUsage | null;
  images: number;
}) {
  logger.info("ai.request.completed", {
    provider: fields.provider,
    model: fields.model,
    attempts: fields.attempts,
    latencyMs: fields.latencyMs,
    inputTokens: fields.usage?.inputTokens ?? null,
    outputTokens: fields.usage?.outputTokens ?? null,
    images: fields.images,
  });
}
