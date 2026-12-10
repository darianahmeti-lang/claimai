import { formatRappen, parseQuantityMilli } from "@/domain/invoice/money";
import type { InvoiceLine } from "@/domain/invoice/types";

/**
 * Compares the lines of a quote (Kostenvoranschlag/Offerte) with the lines
 * of the final invoice.
 *
 * Lines are paired by how similar their descriptions are (words and
 * character trigrams, so "Stossstange hinten ersetzen" and "Ersatz
 * Stossstange hinten" pair up), adjusted for units. Similarity only pairs
 * lines; it never makes a finding by itself. A pairing that is close to
 * another candidate, or weakly similar, is reported as UNCLEAR for a person
 * to assign. Price and quantity differences are facts about the two
 * documents, not errors: work can legitimately change after a quote.
 */

export type ComparisonOutcome =
  | "UNCHANGED"
  | "PRICE_CHANGED"
  | "QUANTITY_CHANGED"
  | "TOTAL_CHANGED"
  | "NEW_IN_INVOICE"
  | "NOT_INVOICED"
  | "UNCLEAR";

export interface ComparisonRow {
  outcome: ComparisonOutcome;
  estimateIndex: number | null;
  invoiceIndex: number | null;
  /** 0..1, how alike the two descriptions are; null for unpaired lines. */
  similarity: number | null;
  totalDeltaRappen: number | null;
  message: string;
}

export interface ComparisonResult {
  rows: ComparisonRow[];
  estimateTotalRappen: number;
  invoiceTotalRappen: number;
  deltaRappen: number;
  /** Change of the total in per mille of the quote (null if the quote total is 0). */
  deltaPermille: number | null;
}

const UNITS: Record<string, string> = {
  h: "h", std: "h", "std.": "h", stunde: "h", stunden: "h", heure: "h", heures: "h", ora: "h", ore: "h",
  stk: "pc", "stk.": "pc", st: "pc", "st.": "pc", stück: "pc", pce: "pc", pcs: "pc", pz: "pc", "pz.": "pc",
  m2: "m2", "m²": "m2", qm: "m2", m: "m", lfm: "m", "m1": "m", m3: "m3", "m³": "m3",
  psch: "lump", "psch.": "lump", pauschal: "lump", pauschale: "lump", forfait: "lump", forfettario: "lump",
  tag: "day", tage: "day", jour: "day", jours: "day", giorno: "day", giorni: "day",
};

export function normalizeUnit(unit: string | null | undefined): string | null {
  if (!unit) return null;
  const u = unit.trim().toLowerCase();
  return UNITS[u] ?? u;
}

const STOP = new Set(["und", "der", "die", "das", "von", "mit", "für", "inkl", "et", "de", "du", "la", "le", "les", "des", "e", "di", "il", "per", "con"]);

function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

function words(s: string): Set<string> {
  return new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)));
}

function trigrams(s: string): Set<string> {
  const t = fold(s).replace(/[^a-z0-9]+/g, " ").trim();
  const grams = new Set<string>();
  for (const w of t.split(" ")) {
    const padded = ` ${w} `;
    for (let i = 0; i + 3 <= padded.length; i++) grams.add(padded.slice(i, i + 3));
  }
  return grams;
}

function overlap(a: Set<string>, b: Set<string>, dice: boolean): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  return dice ? (2 * shared) / (a.size + b.size) : shared / (a.size + b.size - shared);
}

/** How alike two line descriptions (and units) are, 0..1. */
export function lineSimilarity(a: InvoiceLine, b: InvoiceLine): number {
  const text = Math.max(overlap(words(a.description), words(b.description), false), overlap(trigrams(a.description), trigrams(b.description), true));
  const ua = normalizeUnit(a.unit);
  const ub = normalizeUnit(b.unit);
  const unitPenalty = ua && ub && ua !== ub ? 0.2 : 0;
  return Math.max(0, Math.round((text - unitPenalty) * 1000) / 1000);
}

const PAIR_THRESHOLD = 0.45;
const CONFIDENT = 0.6;
const AMBIGUITY_MARGIN = 0.08;

export function compareEstimateWithInvoice(estimate: InvoiceLine[], invoice: InvoiceLine[], currency = "CHF"): ComparisonResult {
  const money = (r: number) => formatRappen(r, currency);
  const scores: { e: number; i: number; s: number }[] = [];
  estimate.forEach((el, e) => invoice.forEach((il, i) => scores.push({ e, i, s: lineSimilarity(el, il) })));
  scores.sort((x, y) => y.s - x.s || x.e - y.e || x.i - y.i);

  const usedE = new Set<number>();
  const usedI = new Set<number>();
  const rows: ComparisonRow[] = [];
  for (const cur of scores) {
    const { e, i, s } = cur;
    if (s < PAIR_THRESHOLD) break;
    if (usedE.has(e) || usedI.has(i)) continue;
    // Another free line almost as similar on either side: do not guess.
    const rival = scores.find(
      (o) =>
        o !== cur &&
        o.s >= PAIR_THRESHOLD &&
        o.s >= s - AMBIGUITY_MARGIN &&
        ((o.e === e && o.i !== i && !usedI.has(o.i)) || (o.i === i && o.e !== e && !usedE.has(o.e))),
    );
    usedE.add(e);
    usedI.add(i);
    const el = estimate[e];
    const il = invoice[i];
    const delta = el.totalRappen != null && il.totalRappen != null ? il.totalRappen - el.totalRappen : null;
    if (rival || s < CONFIDENT) {
      rows.push({
        outcome: "UNCLEAR",
        estimateIndex: e,
        invoiceIndex: i,
        similarity: s,
        totalDeltaRappen: delta,
        message: `Zuordnung unsicher: «${el.description}» (Offerte) und «${il.description}» (Rechnung)${rival ? " – eine weitere Position kommt ebenso in Frage" : ""}. Bitte manuell zuordnen.`,
      });
      continue;
    }
    const qe = parseQuantityMilli(el.quantity ?? null);
    const qi = parseQuantityMilli(il.quantity ?? null);
    const quantityChanged = qe !== null && qi !== null && qe !== qi;
    const priceChanged = el.unitPriceRappen != null && il.unitPriceRappen != null && Math.abs(el.unitPriceRappen - il.unitPriceRappen) > 1;
    const totalChanged = delta !== null && Math.abs(delta) > 1;
    const outcome: ComparisonOutcome = quantityChanged ? "QUANTITY_CHANGED" : priceChanged ? "PRICE_CHANGED" : totalChanged ? "TOTAL_CHANGED" : "UNCHANGED";
    const parts: string[] = [];
    if (quantityChanged) parts.push(`Menge ${el.quantity} → ${il.quantity}${il.unit ? ` ${il.unit}` : ""}`);
    if (priceChanged) parts.push(`Einzelpreis ${money(el.unitPriceRappen!)} → ${money(il.unitPriceRappen!)}`);
    if (totalChanged) parts.push(`Betrag ${money(el.totalRappen!)} → ${money(il.totalRappen!)} (${delta! > 0 ? "+" : ""}${money(delta!)})`);
    rows.push({
      outcome,
      estimateIndex: e,
      invoiceIndex: i,
      similarity: s,
      totalDeltaRappen: delta,
      message: outcome === "UNCHANGED" ? `«${il.description}» wie offeriert.` : `«${il.description}»: ${parts.join(", ")}.`,
    });
  }
  invoice.forEach((il, i) => {
    if (usedI.has(i)) return;
    rows.push({
      outcome: "NEW_IN_INVOICE",
      estimateIndex: null,
      invoiceIndex: i,
      similarity: null,
      totalDeltaRappen: il.totalRappen ?? null,
      message: `«${il.description}» steht in der Rechnung, aber nicht in der Offerte${il.totalRappen != null ? ` (${money(il.totalRappen)})` : ""}.`,
    });
  });
  estimate.forEach((el, e) => {
    if (usedE.has(e)) return;
    rows.push({
      outcome: "NOT_INVOICED",
      estimateIndex: e,
      invoiceIndex: null,
      similarity: null,
      totalDeltaRappen: el.totalRappen != null ? -el.totalRappen : null,
      message: `«${el.description}» war offeriert, steht aber nicht in der Rechnung.`,
    });
  });
  rows.sort((a, b) => (a.invoiceIndex ?? 1e9) - (b.invoiceIndex ?? 1e9) || (a.estimateIndex ?? 1e9) - (b.estimateIndex ?? 1e9));

  const sum = (lines: InvoiceLine[]) => lines.reduce((s, l) => s + (l.totalRappen ?? 0), 0);
  const estimateTotalRappen = sum(estimate);
  const invoiceTotalRappen = sum(invoice);
  const deltaRappen = invoiceTotalRappen - estimateTotalRappen;
  return {
    rows,
    estimateTotalRappen,
    invoiceTotalRappen,
    deltaRappen,
    deltaPermille: estimateTotalRappen ? Math.round((deltaRappen * 1000) / estimateTotalRappen) : null,
  };
}
