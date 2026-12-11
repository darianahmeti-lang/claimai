/**
 * Controlled model comparison for invoice extraction only (no summary,
 * findings, recommendation or draft): the same synthetic cases go to each
 * model with the same prompt, schema, effort and output limit, case by case
 * in turn, so a budget stop leaves both models with the same cases.
 *
 *   npm run invoice:extraction-compare -- --dry-run                 # measuring chain with a perfect reader, no API
 *   AI_API_KEY=… npm run invoice:extraction-compare -- --cases 18 --budget 1 --out docs/benchmarks/x.json
 *
 * Before every request the budget guard checks spent + the most this request
 * can cost (input estimate + max_tokens of output at list price) against the
 * limit and stops the whole run if it would be exceeded.
 */
import fs from "node:fs";
import { generateInvoiceCases, type InvoiceCase } from "@/ai/benchmark/invoice-cases";
import { generateHardInvoiceCases } from "@/ai/benchmark/invoice-cases-hard";
import { renderTextImage } from "@/ai/benchmark/pdf";
import { untrustedReasons } from "@/ai/extraction/tiered-extraction";
import { auditFromAnalysis, invoiceCaseContext, runInvoiceAudit, scoreInvoiceBenchmark, type AuditRun } from "@/ai/benchmark/invoice-score";
import { BudgetGuard, addScores, emptyScore, oracleExtraction, precision, recall, scoreExtraction, type ExtractionFieldScore } from "@/ai/benchmark/extraction-score";
import { ANTHROPIC_PRICES, AnthropicInvoiceExtractor, EXTRACTION_PROMPT_VERSION, costUsd, verifyInvoiceExtraction, type InvoiceExtractionOutput } from "@/ai/extraction/invoice-extraction";
import type { AnthropicEffort } from "@/ai/anthropic-provider";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

interface CallRecord {
  caseId: string;
  variant: string;
  lang: string;
  model: string;
  ok: boolean;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  attempts: number;
  score: ExtractionFieldScore | null;
  engine: AuditRun | null;
  output: InvoiceExtractionOutput | null;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const models = (arg("models") ?? "claude-sonnet-5-5,claude-haiku-5-5").split(",");
  const effort = (arg("effort") ?? "medium") as AnthropicEffort;
  const maxTokens = Number(arg("max-tokens") ?? 10000);
  const budget = new BudgetGuard(Number(arg("budget") ?? 1));
  const offset = Number(arg("offset") ?? 0);
  const set = arg("set") ?? "standard";
  const cases: (InvoiceCase & { layout?: string })[] =
    set === "hard" ? generateHardInvoiceCases({ count: Number(arg("cases") ?? 18), scans: Number(arg("scans") ?? 6) }) : generateInvoiceCases(36).slice(offset, offset + Number(arg("cases") ?? 18));
  const key = process.env.AI_API_KEY;
  if (!dryRun && !key) throw new Error("AI_API_KEY is required (or --dry-run)");
  for (const m of models) if (!ANTHROPIC_PRICES[m]) throw new Error(`No price for ${m}`);
  const extractors = new Map(models.map((m) => [m, new AnthropicInvoiceExtractor(key ?? "dry-run", m, { effort, maxTokens })]));

  const records: CallRecord[] = [];
  const inputs = new Map<string, ReturnType<typeof invoiceCaseContext>["input"]>();
  let stoppedAt: string | null = null;
  outer: for (const c of cases) {
    const input = invoiceCaseContext(c).input;
    // A scan: the printed text only as a photo, no text layer.
    if (c.layout === "scan") {
      for (const d of input.documents) {
        const photo = await renderTextImage(d.text.split("\n"), { rotate: 1.5 });
        d.images = [{ mimeType: "image/jpeg", base64: photo.data.toString("base64"), page: null }];
        d.text = "";
      }
    }
    inputs.set(c.id, input);
    for (const model of models) {
      const ex = extractors.get(model)!;
      const price = ANTHROPIC_PRICES[model];
      // Input estimate: ~1 token per 3 characters of the whole request (generous for this mixed text).
      const worstCase = ((JSON.stringify(ex.buildBody(input)).length / 3) * price.input + maxTokens * price.output) / 1_000_000;
      if (!dryRun && !budget.allows(worstCase)) {
        stoppedAt = `${c.id} (${model}): spent ${budget.spentUsd.toFixed(4)} USD + up to ${worstCase.toFixed(4)} USD would exceed ${budget.limitUsd} USD`;
        break outer;
      }
      const base = { caseId: c.id, variant: c.variant, lang: c.lang, model };
      try {
        const call = dryRun
          ? { output: oracleExtraction(c), usage: { inputTokens: 0, outputTokens: 0 }, latencyMs: 0, attempts: 0 }
          : await ex.extract(input);
        const cost = costUsd(model, call.usage);
        budget.record(cost);
        const verified = verifyInvoiceExtraction(call.output, input);
        records.push({ ...base, ok: true, error: null, ...call.usage, costUsd: cost, latencyMs: call.latencyMs, attempts: call.attempts, score: scoreExtraction(c, verified), engine: auditFromAnalysis(c, verified).run, output: call.output });
      } catch (err) {
        const e = err as Error & { usage?: { inputTokens: number; outputTokens: number }; latencyMs?: number };
        const usage = e.usage ?? { inputTokens: 0, outputTokens: 0 };
        const cost = costUsd(model, usage);
        budget.record(cost);
        records.push({ ...base, ok: false, error: e.message, ...usage, costUsd: cost, latencyMs: e.latencyMs ?? 0, attempts: 1, score: null, engine: null, output: null });
      }
      process.stderr.write(`${c.id} ${model}: ${records.at(-1)!.ok ? "ok" : `FAILED ${records.at(-1)!.error}`} · total ${budget.spentUsd.toFixed(4)} USD\n`);
    }
  }

  // Only cases every model completed enter the comparison, so each model is measured on the same set.
  const done = cases.filter((c) => models.every((m) => records.some((r) => r.caseId === c.id && r.model === m)));

  // The tiered strategy (src/ai/extraction/tiered-extraction.ts), replayed from the two runs without
  // further calls: the low-cost model's answer if it passes ClaimAI's checks, otherwise the stronger
  // model's (scans go to the stronger model directly; the low-cost call is then not made or paid).
  const [strong, cheap] = models;
  if (process.argv.includes("--tiered") && models.length === 2) {
    const tiered = `tiered(${cheap}→${strong})`;
    for (const c of done) {
      const input = inputs.get(c.id)!;
      const low = records.find((r) => r.caseId === c.id && r.model === cheap)!;
      const high = records.find((r) => r.caseId === c.id && r.model === strong)!;
      const scan = input.documents.some((d) => !d.text.trim() && d.images.length);
      const reasons = scan ? ["scan_or_photo"] : low.ok && low.output ? untrustedReasons(verifyInvoiceExtraction(low.output, input), input) : ["call_failed"];
      const chosen = reasons.length ? high : low;
      const cost = (scan ? 0 : low.costUsd) + (reasons.length ? high.costUsd : 0);
      records.push({ ...chosen, model: tiered, costUsd: cost, latencyMs: (scan ? 0 : low.latencyMs) + (reasons.length ? high.latencyMs : 0), error: reasons.length ? `fallback: ${reasons.join(", ")}` : null });
    }
    models.push(tiered);
  }
  const pct = (v: number | null) => (v === null ? "–" : `${(Math.round(v * 1000) / 10).toFixed(1)} %`);
  const usd = (v: number) => `${v.toFixed(4)} USD`;
  const q = (xs: number[], p: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
  };
  const truthEngine = scoreInvoiceBenchmark(done.map((c) => ({ c, run: runInvoiceAudit(c, c.invoice, c.quote) })));

  const perModel = models.map((model) => {
    const rs = records.filter((r) => r.model === model && done.some((c) => c.id === r.caseId));
    const score = rs.reduce((a, r) => (r.score ? addScores(a, r.score) : a), emptyScore());
    const engine = scoreInvoiceBenchmark(
      done.map((c) => {
        const r = rs.find((x) => x.caseId === c.id)!;
        return { c, run: r.engine ?? { invoiceRules: [], quoteRules: [], comparison: c.quote ? [] : null, duplicate: null } };
      }),
    );
    const cost = rs.reduce((s, r) => s + r.costUsd, 0);
    return {
      model,
      calls: rs.length,
      failed: rs.filter((r) => !r.ok).map((r) => `${r.caseId}: ${r.error}`),
      score,
      engine,
      inputTokens: rs.reduce((s, r) => s + r.inputTokens, 0),
      outputTokens: rs.reduce((s, r) => s + r.outputTokens, 0),
      costUsd: cost,
      costPerCase: rs.length ? cost / rs.length : 0,
      latencyP50: q(rs.map((r) => r.latencyMs), 0.5),
      latencyP95: q(rs.map((r) => r.latencyMs), 0.95),
    };
  });

  const out = arg("out");
  if (out) {
    fs.writeFileSync(
      out,
      `${JSON.stringify({ promptVersion: EXTRACTION_PROMPT_VERSION, dryRun, effort, maxTokens, budgetUsd: budget.limitUsd, spentUsd: budget.spentUsd, stoppedAt, prices: ANTHROPIC_PRICES, cases: done.map((c) => c.id), records }, null, 1)}\n`,
    );
  }

  console.log(`# Rechnungsextraktion: ${models.join(" vs. ")}${dryRun ? " (Trockenlauf, perfekter Leser, keine API)" : ""}

Prompt ${EXTRACTION_PROMPT_VERSION}, Effort ${effort}, max_tokens ${maxTokens}. ${done.length} Fälle (${done.map((c) => c.id).join(", ")}).
Ausgegeben: ${usd(budget.spentUsd)} von ${budget.limitUsd} USD.${stoppedAt ? ` **Budget-Stopp** bei ${stoppedAt}.` : ""}

| Kennzahl | ${perModel.map((p) => p.model).join(" | ")} |
|---|${perModel.map(() => "---").join("|")}|
| Precision (Werte) | ${perModel.map((p) => pct(precision(p.score))).join(" | ")} |
| Recall (Werte) | ${perModel.map((p) => pct(recall(p.score))).join(" | ")} |
| Werte richtig / Sollwerte | ${perModel.map((p) => `${p.score.correct} / ${p.score.slots}`).join(" | ")} |
| falsch | ${perModel.map((p) => p.score.wrong).join(" | ")} |
| fehlend | ${perModel.map((p) => p.score.missing).join(" | ")} |
| zusätzlich (nichts gedruckt) | ${perModel.map((p) => p.score.extra).join(" | ")} |
| erfunden (nicht im Dokument) | ${perModel.map((p) => `${p.score.invented} von ${p.score.reported}`).join(" | ")} |
| Positionen mit gefundenem Quellenbeleg | ${perModel.map((p) => `${p.score.positionsWithVerifiedEvidence} / ${p.score.positions}`).join(" | ")} |
| Engine: Precision Befunde | ${perModel.map((p) => pct(p.engine.precision)).join(" | ")} |
| Engine: Recall Befunde | ${perModel.map((p) => pct(p.engine.recall)).join(" | ")} |
| Engine: Fehlalarme (Fälle ohne Fehler) | ${perModel.map((p) => p.engine.falseAlarmCases.length).join(" | ")} |
| Engine: Offertenvergleich exakt | ${perModel.map((p) => `${p.engine.comparisonCasesExact} / ${p.engine.comparisonCases}`).join(" | ")} |
| Engine: Duplikat erkannt | ${perModel.map((p) => `${p.engine.duplicatesFound} / ${p.engine.duplicatesExpected}`).join(" | ")} |
| Fälle mit Abweichung | ${perModel.map((p) => p.engine.failedCases.join(", ") || "keine").join(" | ")} |
| Fehlgeschlagene Aufrufe | ${perModel.map((p) => p.failed.length).join(" | ")} |
| Tokens Eingabe / Ausgabe | ${perModel.map((p) => `${p.inputTokens} / ${p.outputTokens}`).join(" | ")} |
| Kosten gesamt / je Fall | ${perModel.map((p) => `${usd(p.costUsd)} / ${usd(p.costPerCase)}`).join(" | ")} |
| Latenz p50 / p95 | ${perModel.map((p) => `${p.latencyP50} / ${p.latencyP95} ms`).join(" | ")} |

Prüf-Engine auf den gedruckten Sollwerten (Referenz): Precision ${pct(truthEngine.precision)}, Recall ${pct(truthEngine.recall)}, Fehlalarme ${truthEngine.falseAlarmCases.length}, Offertenvergleich ${truthEngine.comparisonCasesExact}/${truthEngine.comparisonCases}, Duplikate ${truthEngine.duplicatesFound}/${truthEngine.duplicatesExpected}.

## Je Fall
| Fall | Variante | ${models.map((m) => `${m}: Werte richtig · Befunde · Kosten · Latenz`).join(" | ")} |
|---|---|${models.map(() => "---").join("|")}|
${done
  .map((c) => {
    const cells = models.map((m) => {
      const r = records.find((x) => x.caseId === c.id && x.model === m)!;
      if (!r.ok) return `FEHLER: ${r.error}`;
      return `${r.score!.correct}/${r.score!.slots} · ${[...r.engine!.invoiceRules, ...r.engine!.quoteRules].join(" ") || "–"} · ${usd(r.costUsd)} · ${r.latencyMs} ms`;
    });
    return `| ${c.id} | ${c.variant} (${c.lang}), erwartet: ${c.expected.invoiceRules.join(" ") || "–"} | ${cells.join(" | ")} |`;
  })
  .join("\n")}

## Abweichungen
${perModel.map((p) => `### ${p.model}\n${p.score.deviations.length ? p.score.deviations.map((d) => `- ${d}`).join("\n") : "keine"}${p.failed.length ? `\n\nFehlgeschlagen:\n${p.failed.map((f) => `- ${f}`).join("\n")}` : ""}`).join("\n\n")}
`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
