import {
  EXTRACTION_FIELDS,
  PROMPT_VERSION,
  RECOMMENDED_ACTIONS,
  type ClaimAnalysis,
  type ExtractionField,
  type Finding,
  type GuardrailEvent,
  type ModelAnalysis,
  type RecommendedAction,
  type VerifiedField,
} from "@/ai/analysis/schema";
import { buildSourceIndex, FIELD_KIND, verifyDocumentDate, verifyStatement, verifyValue } from "@/ai/analysis/verify";
import { REFER_CODES, runChecks, type CheckContext } from "@/ai/analysis/checks";
import { removeContactData, removeDecisionStatements } from "@/ai/analysis/guardrails";
import { auditInvoices } from "@/ai/analysis/invoice-audit";
import type { AIProvider, ProviderResult, ProviderUsage } from "@/ai/provider";
import type { PromptInput } from "@/ai/analysis/prompts";
import type { TieredCall, TieredExtraction } from "@/ai/extraction/tiered-extraction";

/**
 * Turns a provider's answer into the stored ClaimAnalysis. Pure apart from
 * the provider call, so the benchmark runs exactly this code.
 *
 * Order matters: guardrails clean the model's text first, then every value
 * is checked against its sources, then the rule checks run on the verified
 * values, and finally the recommendation is the stricter of the model's
 * and the rules' — rules can raise it, never lower it.
 */

/** Strictest first. */
const PRECEDENCE: RecommendedAction[] = ["REFER_TO_SPECIALIST", "REQUEST_MORE_INFORMATION", "REVIEW_WITH_ATTENTION", "REVIEW_STANDARD"];

export function stricter(a: RecommendedAction, b: RecommendedAction): RecommendedAction {
  return PRECEDENCE.indexOf(a) <= PRECEDENCE.indexOf(b) ? a : b;
}

function ruleFloor(findings: Finding[], missingCount: number, guardrailEvents: GuardrailEvent[]): { action: RecommendedAction; reasons: string[] } {
  const reasons: string[] = [];
  let action: RecommendedAction = "REVIEW_STANDARD";
  const refer = findings.filter((f) => f.source === "RULES" && f.code && REFER_CODES.has(f.code));
  if (refer.length) {
    action = "REFER_TO_SPECIALIST";
    reasons.push(...refer.map((f) => f.description));
  }
  if (missingCount > 0) {
    action = stricter(action, "REQUEST_MORE_INFORMATION");
    reasons.push(`${missingCount} Angabe(n) oder Beleg(e) fehlen laut Regelprüfung.`);
  }
  const attention = findings.filter((f) => f.source === "RULES" && (f.severity !== "LOW" || f.kind === "SECURITY"));
  if (attention.length) {
    action = stricter(action, "REVIEW_WITH_ATTENTION");
    reasons.push(...attention.filter((f) => !refer.includes(f)).map((f) => f.description));
  }
  if (guardrailEvents.length) {
    action = stricter(action, "REVIEW_WITH_ATTENTION");
    reasons.push("Die KI-Antwort enthielt unzulässige Aussagen, die entfernt wurden.");
  }
  return { action, reasons };
}

/** Invoices and quotes as read by the separate extraction step (already checked against their sources). */
export interface ExtractedInvoices {
  lineItems: ClaimAnalysis["lineItems"];
  documents: ClaimAnalysis["documents"];
}

/**
 * The extraction's reading replaces the analysis model's for every document
 * the extraction returned: its type, date, invoice totals and positions.
 * Documents it did not return keep the analysis model's reading.
 */
function withExtractedInvoices(model: ModelAnalysis, ex: ExtractedInvoices | null | undefined): Pick<ModelAnalysis, "lineItems" | "documents"> {
  if (!ex) return model;
  const read = new Map(ex.documents.map((d) => [d.documentId, d]));
  const documents: ModelAnalysis["documents"] = model.documents.map((d) => {
    const x = read.get(d.documentId);
    return x ? { ...d, documentType: x.documentType, documentDate: x.documentDate, invoice: x.invoice } : d;
  });
  for (const x of ex.documents) {
    if (!documents.some((d) => d.documentId === x.documentId)) documents.push(x);
  }
  const lineItems: ModelAnalysis["lineItems"] = [
    ...model.lineItems.filter((li) => li.documentId === null || !read.has(li.documentId)),
    ...ex.lineItems.filter((li) => li.documentId !== null && read.has(li.documentId)),
  ];
  return { documents, lineItems };
}

export function assembleAnalysis(
  model: ModelAnalysis,
  ctx: CheckContext,
  meta: { imagesAnalyzed: number; inputTruncated: boolean; invoiceExtraction?: ExtractedInvoices | null },
): ClaimAnalysis {
  const { input } = ctx;
  // Quotes can only come from an image the model was actually shown.
  const index = buildSourceIndex(input, meta.imagesAnalyzed > 0);
  const events: GuardrailEvent[] = [];

  const summary = removeDecisionStatements(model.summary, "summary", events);
  const rationale = removeDecisionStatements(model.recommendation.rationale, "recommendation", events);
  const draftResponse = removeContactData(removeDecisionStatements(model.draftResponse, "draftResponse", events), events);

  const extraction = Object.fromEntries(
    EXTRACTION_FIELDS.map((f) => {
      const raw = model.extraction[f];
      const value = raw.value?.trim() || null;
      return [f, { value, ...verifyValue(FIELD_KIND[f], value, raw.evidence, index) } satisfies VerifiedField];
    }),
  ) as Record<ExtractionField, VerifiedField>;
  const amountRaw = model.extraction.claimedAmount;
  const amountValue = amountRaw.amount?.trim() || null;
  const claimedAmount = {
    amount: amountValue,
    currency: amountRaw.currency?.trim().toUpperCase() || null,
    ...verifyValue("amount", amountValue, amountRaw.evidence, index),
  };

  const knownDocs = new Map(input.documents.map((d) => [d.documentId, d]));
  // Positions and invoice figures: from the extraction step where it ran, checked here again like the model's own.
  const read = withExtractedInvoices(model, meta.invoiceExtraction);
  const lineItems = read.lineItems
    .filter((li) => li.documentId === null || knownDocs.has(li.documentId))
    .map((li) => ({ ...li, ...verifyValue("amount", li.amount, li.evidence, index) }));
  const documents = read.documents
    .filter((d) => knownDocs.has(d.documentId))
    .map((d) => ({ ...d, filename: knownDocs.get(d.documentId)?.filename ?? null, dateVerification: verifyDocumentDate(d, input) }));

  const modelFindings: Finding[] = model.findings.map((f) => {
    const description = removeDecisionStatements(f.description, "findings", events) || "(Beschreibung durch Leitplanke entfernt)";
    return { kind: f.kind, code: null, description, severity: f.severity, source: "MODEL", ...verifyStatement(f.evidence, index) };
  });

  const checks = runChecks({ extraction: { ...extraction, claimedAmount }, documents, lineItems }, ctx);
  // Invoices and quotes: the model's figures, checked by the deterministic engine.
  const invoices = auditInvoices(lineItems, documents, input);
  const findings = [...checks.findings, ...invoices.findings, ...modelFindings];
  const missingInformation = [
    ...checks.missing,
    ...model.missingInformation.map((m) => ({ code: null, item: m.item, reason: m.reason, source: "MODEL" as const })),
  ];

  const modelAction = RECOMMENDED_ACTIONS.includes(model.recommendation.action) ? model.recommendation.action : "REVIEW_WITH_ATTENTION";
  const floor = ruleFloor(findings, checks.missing.length, events);
  const action = stricter(modelAction, floor.action);

  const values = [...Object.values(extraction), claimedAmount, ...lineItems].filter((v) => v.verification !== "NOT_FOUND");
  return {
    schemaVersion: 2,
    promptVersion: PROMPT_VERSION,
    claimType: model.claimType,
    summary,
    extraction: { ...extraction, claimedAmount },
    lineItems,
    documents,
    skippedDocuments: ctx.skippedDocuments,
    missingInformation,
    findings,
    recommendation: { action, modelAction, rationale, ruleReasons: action === modelAction ? [] : floor.reasons },
    draftResponse,
    invoiceAudit: invoices.audit,
    guardrail: { events },
    policy: ctx.policy,
    quality: {
      extractedValues: values.length,
      verifiedValues: values.filter((v) => v.verification === "VERIFIED").length,
      imageSourceValues: values.filter((v) => v.verification === "IMAGE_SOURCE").length,
      unverifiedOrMismatched: values.filter((v) => v.verification === "UNVERIFIED" || v.verification === "MISMATCH").length,
      documentsAnalyzed: input.documents.length,
      imagesAnalyzed: meta.imagesAnalyzed,
      inputTruncated: meta.inputTruncated,
    },
  };
}

/** What the extraction step did, for the AI run's record (no document content). */
export interface InvoiceExtractionRecord {
  documents: number;
  usedModel: string | null;
  fallbackReasons: string[];
  calls: TieredCall[];
  costUsd: number;
  error: string | null;
}

export interface AnalysisRun {
  analysis: ClaimAnalysis;
  usage: ProviderUsage | null;
  attempts: number;
  latencyMs: number;
  invoiceExtraction: InvoiceExtractionRecord | null;
}

const isInvoiceType = (t: string) => t === "INVOICE" || t === "QUOTE";

/**
 * Runs the extraction step on the documents the analysis model took for
 * invoices or quotes, and on any document carrying a Swiss QR Code. Damage
 * photos and letters are not sent: reading them for positions costs money
 * and yields nothing. Never throws: without a usable extraction the
 * analysis model's own positions stay.
 */
async function extractInvoices(
  extract: (input: PromptInput) => Promise<TieredExtraction>,
  model: ModelAnalysis,
  input: PromptInput,
): Promise<{ extracted: ExtractedInvoices | null; record: InvoiceExtractionRecord | null }> {
  const ids = new Set(model.documents.filter((d) => isInvoiceType(d.documentType)).map((d) => d.documentId));
  const documents = input.documents.filter((d) => (ids.has(d.documentId) || d.qrBillPayload) && (d.text.trim() || d.images.length));
  if (!documents.length) return { extracted: null, record: null };
  try {
    const t = await extract({ ...input, documents });
    const record = { documents: documents.length, usedModel: t.usedModel, fallbackReasons: t.fallbackReasons, calls: t.calls, costUsd: t.costUsd, error: null };
    return { extracted: t.result && { lineItems: t.result.lineItems, documents: t.result.documents }, record };
  } catch (err) {
    return { extracted: null, record: { documents: documents.length, usedModel: null, fallbackReasons: [], calls: [], costUsd: 0, error: (err as Error).message } };
  }
}

/**
 * Calls the provider and assembles the stored analysis. With `extractInvoices`
 * (the tiered extraction), invoices and quotes are read again by the
 * extraction step and its reading is used for their positions and totals.
 */
export async function runClaimAnalysis(
  provider: AIProvider,
  ctx: CheckContext,
  opts: { extractInvoices?: ((input: PromptInput) => Promise<TieredExtraction>) | null } = {},
): Promise<AnalysisRun> {
  // A provider that cannot see images must not be told it has them. The
  // rule checks still see the original input: a photo the mock cannot read
  // is not a missing document.
  const sent = provider.acceptsImages ? ctx.input : { ...ctx.input, documents: ctx.input.documents.map((d) => ({ ...d, images: [] })) };
  const result: ProviderResult = await provider.analyze(sent);
  const { extracted, record } = opts.extractInvoices
    ? await extractInvoices(opts.extractInvoices, result.analysis, ctx.input)
    : { extracted: null, record: null };
  const analysis = assembleAnalysis(result.analysis, ctx, {
    imagesAnalyzed: sent.documents.reduce((n, d) => n + d.images.length, 0),
    inputTruncated: sent.documents.some((d) => d.truncated),
    invoiceExtraction: extracted,
  });
  return { analysis, usage: result.usage, attempts: result.attempts, latencyMs: result.latencyMs, invoiceExtraction: record };
}
