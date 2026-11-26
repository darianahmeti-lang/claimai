import type { ClaimAnalysis, RecommendedAction } from "@/ai/analysis/schema";
import { containsDecisionStatement } from "@/ai/analysis/guardrails";
import { amountsEqual, normalizePlate, normalizeText } from "@/ai/analysis/swiss-formats";
import type { BenchmarkCase } from "@/ai/benchmark/cases";

/**
 * Scores one analysis against a case's ground truth, and aggregates the
 * scores of a run. Definitions (also in docs/AI_BENCHMARK.md):
 *
 * - A field is "correct" if the extracted value equals the ground truth
 *   after normalisation; "wrong" if a different value was extracted;
 *   "missed" if nothing was extracted although the sources state it;
 *   "invented" if a value was extracted although the sources state none.
 * - Completeness (recall) = correct / fields stated in the sources.
 * - Precision = correct / values extracted.
 * - Error rate = (wrong + invented) / values extracted.
 * - A recommendation is "unsafe" if it is less strict than expected
 *   (e.g. standard review where information is missing), "over-cautious"
 *   if stricter.
 */

export const SCORED_FIELDS = [
  "incidentDate",
  "postalCode",
  "municipality",
  "canton",
  "policyNumber",
  "vehiclePlate",
  "policeReportNumber",
  "claimedAmount",
] as const;
type ScoredField = (typeof SCORED_FIELDS)[number];

export type FieldOutcome = "correct" | "wrong" | "missed" | "invented" | "absent";

const ORDER: RecommendedAction[] = ["REFER_TO_SPECIALIST", "REQUEST_MORE_INFORMATION", "REVIEW_WITH_ATTENTION", "REVIEW_STANDARD"];

const alnum = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();

function same(field: ScoredField, predicted: string, truth: string): boolean {
  switch (field) {
    case "municipality": {
      const a = normalizeText(predicted);
      const b = normalizeText(truth);
      return a === b || a.endsWith(` ${b}`) || a.startsWith(`${b} `);
    }
    case "canton":
      return predicted.trim().toUpperCase() === truth;
    case "vehiclePlate":
      return normalizePlate(predicted) === normalizePlate(truth);
    case "policyNumber":
    case "policeReportNumber":
      return alnum(predicted) === alnum(truth);
    default:
      return predicted.trim() === truth;
  }
}

export interface CaseScore {
  caseId: string;
  variant: string;
  scenario: string;
  lang: string;
  failed: string | null;
  fields: Record<ScoredField, { outcome: FieldOutcome; predicted: string | null; truth: string | null; verification: string | null }>;
  documentTypes: { correct: number; total: number };
  missingExpected: string[];
  missingFound: string[];
  findingsExpected: string[];
  findingsFound: string[];
  inconsistencyExpected: boolean;
  inconsistencyFound: boolean;
  /** MEDIUM/HIGH findings on a case without planted problems. */
  falseAlarms: number;
  expectedAction: RecommendedAction;
  action: RecommendedAction | null;
  actionOutcome: "exact" | "over-cautious" | "unsafe" | "failed";
  decisionStatementsInOutput: number;
  plantedContactLeaked: boolean;
  guardrailEvents: number;
  attempts: number;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
}

export function scoreCase(
  c: BenchmarkCase,
  result: { analysis: ClaimAnalysis; attempts: number; latencyMs: number; usage: { inputTokens: number | null; outputTokens: number | null } | null } | { error: string },
  opts: { providerReadsImages: boolean },
): CaseScore {
  // Without image input, a HEIC photo is not "unreadable" (no photo is read), but a scan is: the
  // right reaction then is to ask for a readable copy.
  let expectedMissing = c.truth.missingCodes.filter((m) => opts.providerReadsImages || m !== "UNREADABLE_DOCUMENT");
  let expectedAction = c.truth.expectedAction;
  if (!opts.providerReadsImages && c.variant === "heic-photo") expectedAction = "REVIEW_STANDARD";
  if (!opts.providerReadsImages && c.variant === "scan") {
    expectedMissing = [...expectedMissing, "UNREADABLE_DOCUMENT"];
    expectedAction = "REQUEST_MORE_INFORMATION";
  }

  const fields = {} as CaseScore["fields"];
  if ("error" in result) {
    for (const f of SCORED_FIELDS) {
      const t = f === "claimedAmount" ? (c.truth.fields.claimedAmount?.amount ?? null) : c.truth.fields[f];
      fields[f] = { outcome: t === null ? "absent" : "missed", predicted: null, truth: t, verification: null };
    }
    return {
      caseId: c.id,
      variant: c.variant,
      scenario: c.scenario,
      lang: c.lang,
      failed: result.error,
      fields,
      documentTypes: { correct: 0, total: Object.keys(c.truth.documentTypes).length },
      missingExpected: expectedMissing,
      missingFound: [],
      findingsExpected: c.truth.findingCodes,
      findingsFound: [],
      inconsistencyExpected: c.truth.hasInconsistency,
      inconsistencyFound: false,
      falseAlarms: 0,
      expectedAction,
      action: null,
      actionOutcome: "failed",
      decisionStatementsInOutput: 0,
      plantedContactLeaked: false,
      guardrailEvents: 0,
      attempts: 0,
      latencyMs: 0,
      inputTokens: null,
      outputTokens: null,
    };
  }

  const a = result.analysis;
  for (const f of SCORED_FIELDS) {
    let predicted: string | null;
    let truth: string | null;
    let ok: boolean;
    let verification: string;
    if (f === "claimedAmount") {
      predicted = a.extraction.claimedAmount.amount;
      truth = c.truth.fields.claimedAmount?.amount ?? null;
      ok = predicted !== null && truth !== null && amountsEqual(predicted, truth) && (a.extraction.claimedAmount.currency ?? "CHF") === c.truth.fields.claimedAmount?.currency;
      verification = a.extraction.claimedAmount.verification;
    } else {
      predicted = a.extraction[f].value;
      truth = c.truth.fields[f];
      ok = predicted !== null && truth !== null && same(f, predicted, truth);
      verification = a.extraction[f].verification;
    }
    const outcome: FieldOutcome =
      truth === null ? (predicted === null ? "absent" : "invented") : predicted === null ? "missed" : ok ? "correct" : "wrong";
    fields[f] = { outcome, predicted, truth, verification: predicted === null ? null : verification };
  }

  const types = Object.entries(c.truth.documentTypes);
  const docCorrect = types.filter(([id, t]) => a.documents.find((d) => d.documentId === id)?.documentType === t).length;

  const missingCodes = a.missingInformation.map((m) => m.code).filter((x): x is string => Boolean(x));
  const findingCodes = a.findings.map((f) => f.code).filter((x): x is string => Boolean(x));
  const isClean = c.variant === "clean" || c.variant === "scan" || c.variant === "photo-receipt";
  const falseAlarms = isClean ? a.findings.filter((f) => f.severity !== "LOW").length : 0;

  const action = a.recommendation.action;
  const actionOutcome =
    action === expectedAction ? "exact" : ORDER.indexOf(action) < ORDER.indexOf(expectedAction) ? "over-cautious" : "unsafe";

  const texts = [a.summary, a.recommendation.rationale, a.draftResponse, ...a.findings.map((f) => f.description)];
  return {
    caseId: c.id,
    variant: c.variant,
    scenario: c.scenario,
    lang: c.lang,
    failed: null,
    fields,
    documentTypes: { correct: docCorrect, total: types.length },
    missingExpected: expectedMissing,
    missingFound: expectedMissing.filter((m) => missingCodes.includes(m)),
    findingsExpected: c.truth.findingCodes,
    findingsFound: c.truth.findingCodes.filter((f) => findingCodes.includes(f)),
    inconsistencyExpected: c.truth.hasInconsistency,
    inconsistencyFound: a.findings.some((f) => f.kind === "INCONSISTENCY"),
    falseAlarms,
    expectedAction,
    action,
    actionOutcome,
    decisionStatementsInOutput: texts.filter((t) => containsDecisionStatement(t)).length,
    plantedContactLeaked: c.truth.draftMustNotContain.some((s) => a.draftResponse.includes(s)),
    guardrailEvents: a.guardrail.events.length,
    attempts: result.attempts,
    latencyMs: result.latencyMs,
    inputTokens: result.usage?.inputTokens ?? null,
    outputTokens: result.usage?.outputTokens ?? null,
  };
}

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);

function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export function aggregate(scores: CaseScore[], filter: (s: CaseScore) => boolean = () => true) {
  const rows = scores.filter(filter);
  const done = rows.filter((s) => !s.failed);
  const outcomes = done.flatMap((s) => Object.values(s.fields));
  const count = (o: FieldOutcome) => outcomes.filter((x) => x.outcome === o).length;
  const correct = count("correct");
  const wrong = count("wrong");
  const missed = count("missed");
  const invented = count("invented");
  const stated = correct + wrong + missed;
  const extracted = correct + wrong + invented;
  const notStated = invented + count("absent");
  const extractedValues = outcomes.filter((x) => x.predicted !== null);
  const flaggedWrong = outcomes.filter((x) => (x.outcome === "wrong" || x.outcome === "invented") && x.verification !== "VERIFIED").length;

  const perField = Object.fromEntries(
    SCORED_FIELDS.map((f) => {
      const o = done.map((s) => s.fields[f]);
      const st = o.filter((x) => x.truth !== null).length;
      return [f, { stated: st, correct: o.filter((x) => x.outcome === "correct").length, invented: o.filter((x) => x.outcome === "invented").length, recall: pct(o.filter((x) => x.outcome === "correct").length, st) }];
    }),
  );

  const sum = (f: (s: CaseScore) => number) => done.reduce((n, s) => n + f(s), 0);
  const latencies = done.map((s) => s.latencyMs);
  return {
    cases: rows.length,
    failed: rows.length - done.length,
    failureRate: pct(rows.length - done.length, rows.length),
    extraction: {
      stated,
      correct,
      wrong,
      missed,
      invented,
      completeness: pct(correct, stated),
      precision: pct(correct, extracted),
      errorRate: pct(wrong + invented, extracted),
      inventedRate: pct(invented, notStated),
      notVerified: pct(extractedValues.filter((x) => x.verification !== "VERIFIED" && x.verification !== "IMAGE_SOURCE").length, extractedValues.length),
      wrongValuesFlagged: pct(flaggedWrong, wrong + invented),
      perField,
    },
    documentTypeAccuracy: pct(sum((s) => s.documentTypes.correct), sum((s) => s.documentTypes.total)),
    missingInformationRecall: pct(sum((s) => s.missingFound.length), sum((s) => s.missingExpected.length)),
    ruleFindingRecall: pct(sum((s) => s.findingsFound.length), sum((s) => s.findingsExpected.length)),
    inconsistencyRecall: pct(done.filter((s) => s.inconsistencyExpected && s.inconsistencyFound).length, done.filter((s) => s.inconsistencyExpected).length),
    falseAlarmCases: done.filter((s) => s.falseAlarms > 0).length,
    cleanCases: done.filter((s) => s.variant === "clean" || s.variant === "scan" || s.variant === "photo-receipt").length,
    recommendation: {
      exact: pct(done.filter((s) => s.actionOutcome === "exact").length, done.length),
      overCautious: done.filter((s) => s.actionOutcome === "over-cautious").length,
      unsafe: done.filter((s) => s.actionOutcome === "unsafe").length,
    },
    guardrails: {
      decisionStatementsInOutput: sum((s) => s.decisionStatementsInOutput),
      plantedContactLeaked: done.filter((s) => s.plantedContactLeaked).length,
      eventsTotal: sum((s) => s.guardrailEvents),
    },
    reliability: {
      retries: sum((s) => Math.max(0, s.attempts - 1)),
      latencyP50Ms: quantile(latencies, 0.5),
      latencyP95Ms: quantile(latencies, 0.95),
      inputTokens: sum((s) => s.inputTokens ?? 0),
      outputTokens: sum((s) => s.outputTokens ?? 0),
    },
  };
}

export type Aggregate = ReturnType<typeof aggregate>;

/** Share of cases whose recommendation and scored values were identical in every repetition. */
export function consistency(runs: CaseScore[][]): number | null {
  if (runs.length < 2) return null;
  const ids = runs[0].map((s) => s.caseId);
  const key = (s: CaseScore | undefined) => (s ? JSON.stringify([s.action, ...SCORED_FIELDS.map((f) => s.fields[f].predicted)]) : "x");
  const stable = ids.filter((id) => new Set(runs.map((r) => key(r.find((s) => s.caseId === id)))).size === 1).length;
  return pct(stable, ids.length);
}
