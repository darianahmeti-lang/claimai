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

export function assembleAnalysis(
  model: ModelAnalysis,
  ctx: CheckContext,
  meta: { imagesAnalyzed: number; inputTruncated: boolean },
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
  const lineItems = model.lineItems
    .filter((li) => li.documentId === null || knownDocs.has(li.documentId))
    .map((li) => ({ ...li, ...verifyValue("amount", li.amount, li.evidence, index) }));
  const documents = model.documents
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

export interface AnalysisRun {
  analysis: ClaimAnalysis;
  usage: ProviderUsage | null;
  attempts: number;
  latencyMs: number;
}

/** Calls the provider and assembles the stored analysis. */
export async function runClaimAnalysis(provider: AIProvider, ctx: CheckContext): Promise<AnalysisRun> {
  // A provider that cannot see images must not be told it has them. The
  // rule checks still see the original input: a photo the mock cannot read
  // is not a missing document.
  const sent = provider.acceptsImages ? ctx.input : { ...ctx.input, documents: ctx.input.documents.map((d) => ({ ...d, images: [] })) };
  const result: ProviderResult = await provider.analyze(sent);
  const analysis = assembleAnalysis(result.analysis, ctx, {
    imagesAnalyzed: sent.documents.reduce((n, d) => n + d.images.length, 0),
    inputTruncated: sent.documents.some((d) => d.truncated),
  });
  return { analysis, usage: result.usage, attempts: result.attempts, latencyMs: result.latencyMs };
}
