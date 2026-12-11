import { config } from "@/lib/config";
import { logger } from "@/lib/logger";
import { ANTHROPIC_PRICES, AnthropicInvoiceExtractor } from "@/ai/extraction/invoice-extraction";
import type { InvoiceExtractor } from "@/ai/extraction/tiered-extraction";

export interface InvoiceExtractionTiers {
  primary: InvoiceExtractor;
  fallback: InvoiceExtractor;
}

let override: InvoiceExtractionTiers | null | undefined;
let cached: InvoiceExtractionTiers | null | undefined;

/**
 * The two extractors of the tiered invoice extraction, or null when it is
 * off: AI_INVOICE_EXTRACTION=off, a provider other than Anthropic, no key
 * (the mock provider then answers), or a model without a known price (its
 * cost could not be recorded).
 *
 * Settings as in the live comparison of 10./11.12.2026 (effort medium,
 * max_tokens 10000), see docs/INVOICE_EXTRACTION_MODEL_COMPARISON.md.
 */
export function getInvoiceExtractionTiers(): InvoiceExtractionTiers | null {
  if (override !== undefined) return override;
  if (cached !== undefined) return cached;
  cached = null;
  if (config.AI_INVOICE_EXTRACTION !== "tiered" || config.AI_PROVIDER !== "anthropic" || !config.AI_API_KEY) return cached;
  const models = [config.AI_EXTRACTION_MODEL, config.AI_EXTRACTION_FALLBACK_MODEL];
  const unpriced = models.filter((m) => !ANTHROPIC_PRICES[m]);
  if (unpriced.length) {
    logger.warn("Tiered invoice extraction is off: no price recorded for the model", { models: unpriced });
    return cached;
  }
  const make = (model: string) =>
    new AnthropicInvoiceExtractor(config.AI_API_KEY!, model, { effort: "medium", maxTokens: 10000, timeoutMs: config.AI_TIMEOUT_MS });
  cached = { primary: make(models[0]), fallback: make(models[1]) };
  return cached;
}

/** Tests only: replace the extractors (null: off; undefined: back to the configuration). */
export function setInvoiceExtractionTiersForTests(tiers: InvoiceExtractionTiers | null | undefined) {
  override = tiers;
}
