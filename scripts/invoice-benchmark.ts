/**
 * Invoice audit benchmark on synthetic Swiss invoices and quotes
 * (src/ai/benchmark/invoice-cases.ts).
 *
 *   npm run invoice:benchmark            # rule benchmark: engine on the cases' own data, no AI
 *
 * Writes a Markdown report to stdout. The rule benchmark measures the
 * deterministic checks only; it says nothing about how well a model reads
 * invoices (that run needs an extraction step and is reported separately).
 */
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { runInvoiceAudit, scoreInvoiceBenchmark } from "@/ai/benchmark/invoice-score";

const count = Number(process.argv[process.argv.indexOf("--cases") + 1]) || 36;
const cases = generateInvoiceCases(count);
const started = Date.now();
const results = cases.map((c) => ({ c, run: runInvoiceAudit(c, c.invoice, c.quote) }));
const ms = Date.now() - started;
const s = scoreInvoiceBenchmark(results);
const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 1000) / 10} %`);

console.log(`# Rechnungsprüfung – Regel-Benchmark (ohne KI)

${s.cases} synthetische Fälle (DE/FR/IT, ${new Set(cases.map((c) => c.trade)).size} Gewerke), Laufzeit ${ms} ms.

| Kennzahl | Wert |
|---|---|
| Precision (Befunde) | ${pct(s.precision)} |
| Recall (Befunde) | ${pct(s.recall)} |
| Fehlalarme in Fällen ohne eingebauten Fehler | ${s.falseAlarmCases.length} |
| Offertenvergleich exakt | ${s.comparisonCasesExact} / ${s.comparisonCases} |
| Doppelte Rechnungen erkannt | ${s.duplicatesFound} / ${s.duplicatesExpected} (Fehlalarme ${s.duplicateFalseAlarms}) |
| Fälle mit Abweichung | ${s.failedCases.length ? s.failedCases.join(", ") : "keine"} |

| Regel | richtig | Fehlalarm | übersehen |
|---|---|---|---|
${s.rules.map((r) => `| ${r.rule} | ${r.truePositives} | ${r.falsePositives} | ${r.falseNegatives} |`).join("\n")}
`);
