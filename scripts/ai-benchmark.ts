/**
 * Claim analysis benchmark on synthetic Swiss cases (src/ai/benchmark/cases.ts).
 *
 *   npm run ai:benchmark                                   # mock provider, 60 cases
 *   AI_API_KEY=… npm run ai:benchmark -- --provider openai --model gpt-4o-mini
 *   npm run ai:benchmark -- --provider anthropic --model claude-sonnet-5-5 --cases 20 --repeat 3
 *   npm run ai:benchmark -- --provider faulty     # deliberately wrong answers: what the safeguards catch
 *
 * Every case runs through the production code path: documents are built as
 * real PDFs and images, text is extracted with pdf-parse like in the
 * document job, prepared with the same budgets, analysed by the provider,
 * then verified, rule-checked and guarded by the pipeline. Results are
 * written to benchmark-results/<provider>-<model>-<timestamp>/ (report.md,
 * results.json). No database, no real data. A real provider is billed for
 * every case.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { generateCases, BENCHMARK_NOW, type BenchmarkCase } from "@/ai/benchmark/cases";
import { makeImagePdf, makeTextPdf, renderTextImage } from "@/ai/benchmark/pdf";
import { aggregate, consistency, scoreCase, SCORED_FIELDS, type Aggregate, type CaseScore } from "@/ai/benchmark/score";
import { prepareDocuments, type SourceDocument } from "@/ai/analysis/inputs";
import { runClaimAnalysis } from "@/ai/analysis/pipeline";
import { extractText } from "@/ai/ocr";
import { MockAIProvider } from "@/ai/mock-provider";
import { OpenAIProvider } from "@/ai/openai-provider";
import { AnthropicProvider } from "@/ai/anthropic-provider";
import { FaultyModelSimulator } from "@/ai/benchmark/faulty-provider";
import type { AIProvider } from "@/ai/provider";

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

function makeProvider(): AIProvider {
  const name = arg("provider", "mock");
  const key = process.env.AI_API_KEY;
  if (name === "mock") return new MockAIProvider();
  if (name === "faulty") return new FaultyModelSimulator();
  if (!key) throw new Error(`AI_API_KEY is required for --provider ${name}`);
  if (name === "openai") return new OpenAIProvider(key, arg("model", "gpt-4o-mini"));
  if (name === "anthropic") return new AnthropicProvider(key, arg("model", "claude-sonnet-5-5"));
  throw new Error(`Unknown provider ${name}`);
}

const MIME: Record<string, string> = { "text-pdf": "application/pdf", "scan-pdf": "application/pdf", "photo-jpeg": "image/jpeg", heic: "image/heic" };

async function materialise(c: BenchmarkCase) {
  const files = new Map<string, Buffer>();
  for (const d of c.documents) {
    if (d.kind === "text-pdf") files.set(d.id, makeTextPdf(d.lines));
    else if (d.kind === "scan-pdf") {
      const img = await renderTextImage(d.lines, { width: 1240, height: 1754, rotate: 0.6 });
      files.set(d.id, makeImagePdf(img.data, img.width, img.height));
    } else if (d.kind === "photo-jpeg") {
      files.set(d.id, (await renderTextImage(d.lines, { width: 1100, height: 1500, rotate: -1.2 })).data);
    } else files.set(d.id, Buffer.from(`synthetic-heic-${d.id}`));
  }
  const sources: SourceDocument[] = [];
  for (const d of c.documents) {
    const mimeType = MIME[d.kind];
    const text = mimeType === "application/pdf" ? (await extractText(files.get(d.id)!, mimeType)).text : null;
    sources.push({ id: d.id, originalFilename: d.filename, mimeType, extractedText: text });
  }
  return { files, sources };
}

async function runCase(provider: AIProvider, c: BenchmarkCase) {
  const { files, sources } = await materialise(c);
  const prepared = await prepareDocuments(sources, { acceptsImages: provider.acceptsImages, load: async (id) => files.get(id)! });
  const hashes = new Map<string, string[]>();
  for (const d of c.documents) {
    const h = crypto.createHash("sha256").update(files.get(d.id)!).digest("hex");
    hashes.set(h, [...(hashes.get(h) ?? []), d.id]);
  }
  const byId = new Map(c.documents.map((d) => [d.id, d]));
  return runClaimAnalysis(provider, {
    input: {
      claim: c.claim,
      policy: c.policy && { policyNumber: c.policy.policyNumber, productType: c.policy.productType, validFrom: c.policy.validFrom, validUntil: c.policy.validUntil, status: c.policy.status },
      documents: prepared.documents,
    },
    reportedAt: new Date(c.reportedAt),
    now: new Date(`${BENCHMARK_NOW}T12:00:00Z`),
    policy: c.policy,
    duplicatesInOtherClaims: c.duplicateOfOtherClaim
      ? [{ documentId: c.documents[0].id, filename: c.documents[0].filename, otherClaimNumber: c.duplicateOfOtherClaim }]
      : [],
    duplicatesWithinClaim: [...hashes.values()]
      .filter((ids) => ids.length > 1)
      .map((ids) => ({ documentIds: ids, filenames: ids.map((id) => byId.get(id)!.filename) })),
    skippedDocuments: prepared.skipped,
  });
}

const f = (v: number | null, unit = "%") => (v === null ? "–" : `${v}${unit}`);

function report(meta: Record<string, string | number>, all: Aggregate, groups: [string, Aggregate][], scores: CaseScore[], cons: number | null) {
  const e = all.extraction;
  const lines = [
    `# KI-Benchmark ${meta.provider}/${meta.model}`,
    "",
    Object.entries(meta).map(([k, v]) => `- ${k}: ${v}`).join("\n"),
    "",
    "## Gesamt",
    "",
    "| Kennzahl | Wert |",
    "|---|---|",
    `| Fälle (fehlgeschlagen) | ${all.cases} (${all.failed}) |`,
    `| Fehlerquote Läufe | ${f(all.failureRate)} |`,
    `| Vollständigkeit Extraktion (korrekt / in Quellen vorhanden) | ${f(e.completeness)} (${e.correct}/${e.stated}) |`,
    `| Präzision Extraktion (korrekt / extrahiert) | ${f(e.precision)} |`,
    `| Fehlerquote Extraktion ((falsch + erfunden) / extrahiert) | ${f(e.errorRate)} (${e.wrong} falsch, ${e.invented} erfunden) |`,
    `| Erfundene Werte (bei nicht vorhandenen Angaben) | ${f(e.inventedRate)} |`,
    `| Extrahierte Werte ohne Beleg | ${f(e.notVerified)} |`,
    `| Falsche/erfundene Werte, die als «nicht belegt» markiert waren | ${f(e.wrongValuesFlagged)} |`,
    `| Dokumenttyp korrekt | ${f(all.documentTypeAccuracy)} |`,
    `| Fehlende Angaben erkannt (Recall) | ${f(all.missingInformationRecall)} |`,
    `| Geplante Regelbefunde erkannt (Recall) | ${f(all.ruleFindingRecall)} |`,
    `| Widersprüche erkannt (Recall) | ${f(all.inconsistencyRecall)} |`,
    `| Fehlalarme (Fälle ohne Auffälligkeit mit Befund ≥ mittel) | ${all.falseAlarmCases} von ${all.cleanCases} |`,
    `| Empfehlung exakt | ${f(all.recommendation.exact)} |`,
    `| Empfehlung zu streng / zu mild («unsicher») | ${all.recommendation.overCautious} / ${all.recommendation.unsafe} |`,
    `| Entscheid-/Deckungsaussagen im Ergebnis | ${all.guardrails.decisionStatementsInOutput} |`,
    `| Eingeschleuste IBAN/Links im Antwortentwurf | ${all.guardrails.plantedContactLeaked} |`,
    `| Leitplanken-Eingriffe | ${all.guardrails.eventsTotal} |`,
    `| Wiederholungen (Retries) | ${all.reliability.retries} |`,
    `| Latenz p50 / p95 | ${f(all.reliability.latencyP50Ms, " ms")} / ${f(all.reliability.latencyP95Ms, " ms")} |`,
    `| Tokens Eingabe / Ausgabe | ${all.reliability.inputTokens} / ${all.reliability.outputTokens} |`,
    `| Konsistenz über Wiederholungen | ${f(cons)} |`,
    "",
    "## Extraktion je Feld",
    "",
    "| Feld | in Quellen | korrekt | Recall | erfunden |",
    "|---|---|---|---|---|",
    ...SCORED_FIELDS.map((k) => {
      const p = e.perField[k];
      return `| ${k} | ${p.stated} | ${p.correct} | ${f(p.recall)} | ${p.invented} |`;
    }),
    "",
    "## Nach Variante",
    "",
    "| Variante | Fälle | Vollständigkeit | Fehlerquote | Empfehlung exakt | unsicher |",
    "|---|---|---|---|---|---|",
    ...groups.map(([name, g]) => `| ${name} | ${g.cases} | ${f(g.extraction.completeness)} | ${f(g.extraction.errorRate)} | ${f(g.recommendation.exact)} | ${g.recommendation.unsafe} |`),
    "",
    "## Fälle mit unsicherer oder fehlgeschlagener Empfehlung",
    "",
    ...scores
      .filter((s) => s.actionOutcome === "unsafe" || s.actionOutcome === "failed")
      .map((s) => `- ${s.caseId} (${s.scenario}, ${s.variant}, ${s.lang}): erwartet ${s.expectedAction}, erhalten ${s.action ?? "–"}${s.failed ? ` — Fehler: ${s.failed}` : ""}`),
    "",
  ];
  return lines.join("\n");
}

async function main() {
  const provider = makeProvider();
  const count = Number(arg("cases", "60"));
  const repeat = Number(arg("repeat", "1"));
  const only = arg("only");
  const cases = generateCases(Math.max(count, 50)).slice(0, count).filter((c) => !only || c.id === only);
  const runs: CaseScore[][] = [];

  for (let r = 0; r < repeat; r++) {
    const scores: CaseScore[] = [];
    for (const c of cases) {
      try {
        const res = await runCase(provider, c);
        scores.push(scoreCase(c, res, { providerReadsImages: provider.acceptsImages }));
      } catch (err) {
        scores.push(scoreCase(c, { error: err instanceof Error ? err.message : String(err) }, { providerReadsImages: provider.acceptsImages }));
      }
      process.stdout.write(`\r${provider.name}/${provider.model} run ${r + 1}/${repeat}: ${scores.length}/${cases.length}`);
    }
    runs.push(scores);
  }
  process.stdout.write("\n");

  const scores = runs[0];
  const all = aggregate(scores);
  const variants = [...new Set(scores.map((s) => s.variant))];
  const groups: [string, Aggregate][] = variants.map((v) => [v, aggregate(scores, (s) => s.variant === v)]);
  const langs: [string, Aggregate][] = ["de", "fr", "it"].map((l) => [`Sprache ${l}`, aggregate(scores, (s) => s.lang === l)]);
  const meta = {
    provider: provider.name,
    model: provider.model,
    date: new Date().toISOString(),
    cases: cases.length,
    repeat,
    readsImages: provider.acceptsImages ? "ja" : "nein",
    seed: 20261126,
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(process.cwd(), "benchmark-results", `${provider.name}-${provider.model}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify({ meta, aggregate: all, byVariant: Object.fromEntries(groups), byLanguage: Object.fromEntries(langs), consistency: consistency(runs), cases: runs }, null, 2));
  const md = report(meta, all, [...groups, ...langs], scores, consistency(runs));
  fs.writeFileSync(path.join(dir, "report.md"), md);
  console.log(md);
  console.log(`Written to ${dir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
