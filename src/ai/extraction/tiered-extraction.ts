import type { PromptInput } from "@/ai/analysis/prompts";
import { costUsd, verifyInvoiceExtraction, type ExtractionCall, type VerifiedInvoiceExtraction } from "@/ai/extraction/invoice-extraction";

/**
 * Invoice extraction in two tiers: a low-cost model reads first; a stronger
 * model reads again only when the first result cannot be trusted as it is.
 * Trust is decided by ClaimAI's own checks, never by the model:
 *
 * - the call failed (no valid answer, cut off, refused, API error),
 * - a position's quote was not found in the document's text,
 * - a document whose text states a total came back without a total found in that text,
 * - a document with text was left out of the answer.
 *
 * Documents without a text layer (scans, photos) cannot be checked against
 * text, so they go to the stronger model directly. Quality first: the cheap
 * model is used only where its answer passes the same checks.
 */

export interface InvoiceExtractor {
  readonly model: string;
  extract(input: Pick<PromptInput, "documents">): Promise<ExtractionCall>;
}

export interface TieredCall {
  model: string;
  ok: boolean;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface TieredExtraction {
  result: VerifiedInvoiceExtraction | null;
  /** The model whose answer is used, or null if no answer could be used. */
  usedModel: string | null;
  /** Why the stronger model was asked; empty if the first answer was used. */
  fallbackReasons: string[];
  calls: TieredCall[];
  costUsd: number;
}

const TOTAL_LABEL = /\b(total|totale|gesamt|rechnungsbetrag|montant|importo|zu bezahlen|à payer|da pagare)\b/i;

/** Reasons not to trust an extraction as it is (empty: trust it). */
export function untrustedReasons(ex: VerifiedInvoiceExtraction, input: Pick<PromptInput, "documents">): string[] {
  const reasons = new Set<string>();
  for (const d of input.documents) {
    if (!d.text.trim()) continue;
    const doc = ex.documents.find((x) => x.documentId === d.documentId);
    if (!doc) {
      reasons.add("document_missing");
      continue;
    }
    if (doc.documentType !== "INVOICE" && doc.documentType !== "QUOTE") continue;
    const positions = ex.lineItems.filter((l) => l.documentId === d.documentId);
    if (positions.some((l) => l.verification !== "VERIFIED")) reasons.add("position_not_in_text");
    if (!positions.length) reasons.add("no_positions");
    if (TOTAL_LABEL.test(d.text)) {
      const audit = ex.invoiceAudit.documents.find((a) => a.documentId === d.documentId);
      if (!doc.invoice.grossTotal || !audit?.totalsChecked) reasons.add("totals_not_confirmed");
    }
  }
  return [...reasons];
}

const imageOnly = (input: Pick<PromptInput, "documents">) => input.documents.some((d) => !d.text.trim() && d.images.length > 0);

export async function extractTiered(primary: InvoiceExtractor, fallback: InvoiceExtractor, input: PromptInput): Promise<TieredExtraction> {
  const calls: TieredCall[] = [];
  const run = async (ex: InvoiceExtractor): Promise<VerifiedInvoiceExtraction | null> => {
    try {
      const call = await ex.extract(input);
      calls.push({ model: ex.model, ok: true, error: null, ...call.usage, costUsd: costUsd(ex.model, call.usage), latencyMs: call.latencyMs });
      return verifyInvoiceExtraction(call.output, input);
    } catch (err) {
      const e = err as Error & { usage?: { inputTokens: number; outputTokens: number }; latencyMs?: number };
      const usage = e.usage ?? { inputTokens: 0, outputTokens: 0 };
      calls.push({ model: ex.model, ok: false, error: e.message, ...usage, costUsd: costUsd(ex.model, usage), latencyMs: e.latencyMs ?? 0 });
      return null;
    }
  };
  const total = () => calls.reduce((s, c) => s + c.costUsd, 0);

  let reasons: string[];
  let first: VerifiedInvoiceExtraction | null = null;
  if (imageOnly(input)) {
    reasons = ["scan_or_photo"];
  } else {
    first = await run(primary);
    reasons = first ? untrustedReasons(first, input) : ["call_failed"];
    if (first && !reasons.length) return { result: first, usedModel: primary.model, fallbackReasons: [], calls, costUsd: total() };
  }
  const second = await run(fallback);
  // If the stronger model fails, the first answer is still usable: the audit only computes with confirmed values.
  const result = second ?? first;
  return { result, usedModel: second ? fallback.model : first ? primary.model : null, fallbackReasons: reasons, calls, costUsd: total() };
}
