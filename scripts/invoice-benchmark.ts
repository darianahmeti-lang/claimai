/**
 * Invoice audit benchmark on synthetic Swiss invoices and quotes
 * (src/ai/benchmark/invoice-cases.ts).
 *
 *   npm run invoice:benchmark                                   # rules only: engine on the cases' own data, no AI
 *   npm run invoice:benchmark -- --provider mock                # full chain with the demo simulation (no model)
 *   AI_API_KEY=… npm run invoice:benchmark -- --provider anthropic --model claude-sonnet-5-5 --cases 5 [--offset 11]
 *
 * With a provider, the model reads the printed text of each quote and
 * invoice, the analysis pipeline checks its figures with the deterministic
 * engine, and the QR code data comes from a simulated decoder. The report
 * separates the rule benchmark from the extraction run; a simulation run is
 * never a measure of model quality.
 */
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { auditFromAnalysis, invoiceCaseContext, runInvoiceAudit, scoreInvoiceBenchmark, type AuditRun } from "@/ai/benchmark/invoice-score";
import { runClaimAnalysis } from "@/ai/analysis/pipeline";
import { MockAIProvider } from "@/ai/mock-provider";
import { AnthropicProvider } from "@/ai/anthropic-provider";
import { OpenAIProvider } from "@/ai/openai-provider";
import type { AIProvider } from "@/ai/provider";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function makeProvider(name: string): AIProvider {
  if (name === "mock") return new MockAIProvider();
  const key = process.env.AI_API_KEY;
  if (!key) throw new Error(`AI_API_KEY is required for --provider ${name}`);
  if (name === "anthropic") return new AnthropicProvider(key, arg("model") ?? "claude-sonnet-5-5");
  if (name === "openai") return new OpenAIProvider(key, arg("model") ?? "gpt-4o-mini");
  throw new Error(`Unknown provider ${name}`);
}

async function main() {
  const providerName = arg("provider");
  const offset = Number(arg("offset") ?? 0);
  const cases = generateInvoiceCases(36).slice(offset, offset + Number(arg("cases") ?? 36));
  const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 1000) / 10} %`);
  const results: { c: (typeof cases)[number]; run: AuditRun }[] = [];
  const latencies: number[] = [];
  let fields = 0;
  let correct = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const errors: string[] = [];
  const started = Date.now();

  if (!providerName) {
    for (const c of cases) results.push({ c, run: runInvoiceAudit(c, c.invoice, c.quote) });
  } else {
    const provider = makeProvider(providerName);
    for (const c of cases) {
      try {
        const res = await runClaimAnalysis(provider, invoiceCaseContext(c));
        const scored = auditFromAnalysis(c, res.analysis);
        results.push({ c, run: scored.run });
        fields += scored.extraction.fields;
        correct += scored.extraction.correct;
        latencies.push(res.latencyMs);
        inputTokens += res.usage?.inputTokens ?? 0;
        outputTokens += res.usage?.outputTokens ?? 0;
      } catch (err) {
        errors.push(`${c.id}: ${err instanceof Error ? err.message : String(err)}`);
        results.push({ c, run: { invoiceRules: [], quoteRules: [], comparison: c.quote ? [] : null, duplicate: null } });
      }
    }
  }
  const s = scoreInvoiceBenchmark(results);
  const sorted = [...latencies].sort((a, b) => a - b);
  const q = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null);
  const title = providerName ? `Extraktion + Prüfung (${providerName}${providerName === "mock" ? ", Demo-Simulation ohne Modell" : `, ${arg("model") ?? "Standardmodell"}`})` : "Regel-Benchmark (ohne KI)";

  console.log(`# Rechnungsprüfung – ${title}

${s.cases} synthetische Fälle (DE/FR/IT), Laufzeit ${Math.round((Date.now() - started) / 100) / 10} s.

| Kennzahl | Wert |
|---|---|
| Precision (Befunde) | ${pct(s.precision)} |
| Recall (Befunde) | ${pct(s.recall)} |
| Fehlalarme in Fällen ohne eingebauten Fehler | ${s.falseAlarmCases.length}${s.falseAlarmCases.length ? ` (${s.falseAlarmCases.join(", ")})` : ""} |
| Offertenvergleich exakt | ${s.comparisonCasesExact} / ${s.comparisonCases} |
| Doppelte Rechnungen erkannt | ${s.duplicatesFound} / ${s.duplicatesExpected} (Fehlalarme ${s.duplicateFalseAlarms}) |
| Fälle mit Abweichung | ${s.failedCases.length ? s.failedCases.join(", ") : "keine"} |${
    providerName
      ? `
| Extrahierte Werte korrekt | ${fields ? pct(correct / fields) : "–"} (${correct}/${fields}) |
| Fehlgeschlagene Läufe | ${errors.length} |
| Latenz p50 / p95 | ${q(0.5) ?? "–"} ms / ${q(0.95) ?? "–"} ms |
| Tokens Eingabe / Ausgabe | ${inputTokens} / ${outputTokens} |`
      : ""
  }

| Regel | richtig | Fehlalarm | übersehen |
|---|---|---|---|
${s.rules.map((r) => `| ${r.rule} | ${r.truePositives} | ${r.falsePositives} | ${r.falseNegatives} |`).join("\n")}
${errors.length ? `\nFehler:\n${errors.map((e) => `- ${e}`).join("\n")}\n` : ""}${
    s.failedCases.length
      ? `\nAbweichungen je Fall:\n${results
          .filter(({ c }) => s.failedCases.includes(c.id))
          .map(({ c, run }) => `- ${c.id} (${c.variant}, ${c.lang}): erwartet ${JSON.stringify(c.expected.invoiceRules)}${c.expected.comparison ? ` / Vergleich ${JSON.stringify(c.expected.comparison)}` : ""}, erhalten ${JSON.stringify([...run.invoiceRules, ...run.quoteRules])}${run.comparison ? ` / Vergleich ${JSON.stringify(run.comparison)}` : ""}`)
          .join("\n")}\n`
      : ""
  }`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
