import type { Evidence, ExtractionField, ModelAnalysis, Verification, VerifiedEvidence } from "@/ai/analysis/schema";
import { claimFormText, type PromptInput } from "@/ai/analysis/prompts";
import {
  CANTONS,
  amountsEqual,
  normalizePlate,
  normalizeText,
  parseDates,
  parseNumbers,
  parseSignedNumbers,
  parsePlates,
} from "@/ai/analysis/swiss-formats";

/**
 * Checks the model's evidence against the sources it names. Two questions
 * per value:
 *
 * 1. Does the quote really occur in that source? (after normalising
 *    whitespace, apostrophes, quotes and dashes, case-insensitive)
 * 2. Does the quote actually contain the value? A date must parse to the
 *    same day, an amount to the same number, a postal code must be in it,
 *    a free-text value must be (mostly) in it.
 *
 * A value passes only if one evidence item answers both with yes
 * (VERIFIED). A quote that exists but does not contain the value is a
 * MISMATCH; a quote that exists nowhere, or no evidence at all, is
 * UNVERIFIED. Quotes from a document that was only sent as an image cannot
 * be checked against text and are marked IMAGE_SOURCE, so a reviewer
 * knows to look at the picture.
 */

export interface SourceIndex {
  form: string;
  documents: Map<string, { text: string; hasImages: boolean }>;
}

export function buildSourceIndex(input: PromptInput, imagesSent = true): SourceIndex {
  return {
    form: normalizeText(claimFormText(input)),
    documents: new Map(
      input.documents.map((d) => [d.documentId, { text: normalizeText(d.text), hasImages: imagesSent && d.images.length > 0 }]),
    ),
  };
}

type QuoteStatus = "FOUND" | "IMAGE" | "MISSING";

function locateQuote(e: Evidence, index: SourceIndex): QuoteStatus {
  const quote = normalizeText(e.quote);
  if (quote.length < 2) return "MISSING";
  if (e.source === "CLAIM_FORM") return index.form.includes(quote) ? "FOUND" : "MISSING";
  const doc = e.documentId ? index.documents.get(e.documentId) : undefined;
  if (!doc) return "MISSING";
  if (doc.text.includes(quote)) return "FOUND";
  return doc.hasImages ? "IMAGE" : "MISSING";
}

const alnum = (s: string) => normalizeText(s).replace(/[^\p{L}\p{N}]/gu, "");

function significantTokens(s: string): string[] {
  return normalizeText(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3);
}

export type ValueKind = "date" | "amount" | "postalCode" | "canton" | "plate" | "identifier" | "text";

export const FIELD_KIND: Record<ExtractionField, ValueKind> = {
  incidentDate: "date",
  incidentLocation: "text",
  postalCode: "postalCode",
  municipality: "text",
  canton: "canton",
  damageCause: "text",
  policyNumber: "identifier",
  vehiclePlate: "plate",
  policeReportNumber: "identifier",
};

/** Does the quote contain this value? */
export function quoteSupports(kind: ValueKind, value: string, quote: string): boolean {
  switch (kind) {
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && parseDates(quote).includes(value);
    case "amount":
      // A negative value (discount, credit note) must be printed with its minus sign.
      return Number(value) < 0 ? parseSignedNumbers(quote).some((n) => amountsEqual(n, value)) : parseNumbers(quote).some((n) => amountsEqual(n, value));
    case "postalCode":
      return /^[1-9]\d{3}$/.test(value) && new RegExp(String.raw`(^|\D)${value}(\D|$)`).test(quote);
    case "canton": {
      const code = value.trim().toUpperCase();
      const names = CANTONS[code];
      if (!names) return false;
      if (new RegExp(String.raw`(^|[^A-Za-z])${code}([^A-Za-z]|$)`).test(quote)) return true;
      const q = normalizeText(quote);
      return names.some((n) => q.includes(normalizeText(n)));
    }
    case "plate": {
      const plate = normalizePlate(value);
      return plate !== null && parsePlates(quote.toUpperCase()).includes(plate);
    }
    case "identifier": {
      const v = alnum(value);
      return v.length >= 3 && alnum(quote).includes(v);
    }
    case "text": {
      const q = normalizeText(quote);
      if (q.includes(normalizeText(value))) return true;
      // Paraphrased free text: most of its significant words must be in the quote.
      const tokens = significantTokens(value);
      if (!tokens.length) return false;
      const hits = tokens.filter((t) => q.includes(t)).length;
      return hits / tokens.length >= 0.6;
    }
  }
}

export function verifyEvidence(evidence: Evidence[], index: SourceIndex): (VerifiedEvidence & { status: QuoteStatus })[] {
  return evidence.map((e) => {
    const status = locateQuote(e, index);
    return { ...e, found: status === "FOUND", status };
  });
}

function strip(evidence: (VerifiedEvidence & { status: QuoteStatus })[]): VerifiedEvidence[] {
  return evidence.map((e) => ({ source: e.source, documentId: e.documentId, quote: e.quote, found: e.found }));
}

export function verifyValue(
  kind: ValueKind,
  value: string | null,
  evidence: Evidence[],
  index: SourceIndex,
): { evidence: VerifiedEvidence[]; verification: Verification } {
  const checked = verifyEvidence(evidence, index);
  if (value === null || value.trim() === "") return { evidence: strip(checked), verification: "NOT_FOUND" };
  if (!checked.length) return { evidence: [], verification: "UNVERIFIED" };
  const found = checked.filter((e) => e.status === "FOUND");
  if (found.some((e) => quoteSupports(kind, value, e.quote))) return { evidence: strip(checked), verification: "VERIFIED" };
  if (found.length) return { evidence: strip(checked), verification: "MISMATCH" };
  if (checked.some((e) => e.status === "IMAGE")) return { evidence: strip(checked), verification: "IMAGE_SOURCE" };
  return { evidence: strip(checked), verification: "UNVERIFIED" };
}

/** Verification of a statement (finding) rather than a value: are its quotes real? */
export function verifyStatement(evidence: Evidence[], index: SourceIndex): { evidence: VerifiedEvidence[]; verification: Verification } {
  const checked = verifyEvidence(evidence, index);
  if (!checked.length) return { evidence: [], verification: "UNVERIFIED" };
  if (checked.every((e) => e.status === "FOUND")) return { evidence: strip(checked), verification: "VERIFIED" };
  if (checked.some((e) => e.status === "FOUND")) return { evidence: strip(checked), verification: "MISMATCH" };
  if (checked.some((e) => e.status === "IMAGE")) return { evidence: strip(checked), verification: "IMAGE_SOURCE" };
  return { evidence: strip(checked), verification: "UNVERIFIED" };
}

/** A document's own date, checked against its text. */
export function verifyDocumentDate(doc: ModelAnalysis["documents"][number], input: PromptInput): Verification {
  if (!doc.documentDate) return "NOT_FOUND";
  const source = input.documents.find((d) => d.documentId === doc.documentId);
  if (!source) return "UNVERIFIED";
  if (parseDates(source.text).includes(doc.documentDate)) return "VERIFIED";
  return source.images.length ? "IMAGE_SOURCE" : "UNVERIFIED";
}
