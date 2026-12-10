import type { InvoiceCase, InvoiceDocument } from "@/ai/benchmark/invoice-cases";
import type { VerifiedInvoiceExtraction } from "@/ai/extraction/invoice-extraction";
import { quoteSupports } from "@/ai/analysis/verify";
import { parseRappen, parseRateBp } from "@/domain/invoice/money";

/**
 * Field-level score of one invoice extraction against the case's printed
 * truth. Every printed figure is a slot: per position its total, quantity
 * and unit price, per document its number, date, subtotal, VAT rate, VAT
 * amount and total. Positions are matched in printed order.
 *
 * - correct / wrong / missing: slots with a printed value that the model
 *   got right, got wrong, or left empty
 * - extra: a value given where nothing is printed (also every field of a
 *   position that does not exist)
 * - invented: a reported value that does not occur in the document text at
 *   all — independent of the truth, the measure of fabrication
 * - evidence: positions whose quote ClaimAI found in the text with the amount
 *
 * Precision = correct / (correct + wrong + extra); recall = correct / slots.
 */
export interface ExtractionFieldScore {
  slots: number;
  correct: number;
  wrong: number;
  missing: number;
  extra: number;
  reported: number;
  invented: number;
  positions: number;
  positionsWithVerifiedEvidence: number;
  /** "INV-003 invoice line 2 amount: expected 380.00, got 38.00" */
  deviations: string[];
}

type Kind = "amount" | "quantity" | "number" | "date" | "rate";

function present(kind: Kind, value: string, text: string): boolean {
  switch (kind) {
    case "amount":
      return quoteSupports("amount", value, text);
    case "date":
      return quoteSupports("date", value, text);
    case "quantity": {
      const n = Number(value.replace(",", "."));
      return [...text.matchAll(/\d+(?:[.,]\d+)?/g)].some((m) => Number(m[0].replace(",", ".")) === n);
    }
    case "rate": {
      const bp = parseRateBp(value);
      return bp !== null && [...text.matchAll(/(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g)].some((m) => parseRateBp(m[1]) === bp);
    }
    case "number": {
      const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
      return alnum(value).length > 0 && alnum(text).includes(alnum(value));
    }
  }
}

function equal(kind: Kind, truth: string, got: string): boolean {
  switch (kind) {
    case "amount":
      return parseRappen(truth) !== null && parseRappen(truth) === parseRappen(got);
    case "quantity":
      return Number(truth.replace(",", ".")) === Number(got.replace(",", "."));
    case "rate":
      return parseRateBp(truth) !== null && parseRateBp(truth) === parseRateBp(got);
    default:
      return truth.trim() === got.trim();
  }
}

const money = (rappen: number | null | undefined) => (rappen === null || rappen === undefined ? null : (rappen / 100).toFixed(2));

export function scoreExtraction(c: InvoiceCase, ex: VerifiedInvoiceExtraction): ExtractionFieldScore {
  const s: ExtractionFieldScore = { slots: 0, correct: 0, wrong: 0, missing: 0, extra: 0, reported: 0, invented: 0, positions: 0, positionsWithVerifiedEvidence: 0, deviations: [] };

  const slot = (where: string, kind: Kind, truth: string | null, got: string | null | undefined, text: string) => {
    const value = got?.trim() ? got.trim() : null;
    if (value !== null) {
      s.reported++;
      if (!present(kind, value, text)) s.invented++;
    }
    if (truth === null) {
      if (value !== null) {
        s.extra++;
        s.deviations.push(`${where}: nothing printed, got ${value}`);
      }
      return;
    }
    s.slots++;
    if (value === null) {
      s.missing++;
      s.deviations.push(`${where}: expected ${truth}, missing`);
    } else if (equal(kind, truth, value)) s.correct++;
    else {
      s.wrong++;
      s.deviations.push(`${where}: expected ${truth}, got ${value}`);
    }
  };

  for (const [kind, truth] of [["quote", c.quote], ["invoice", c.invoice]] as [string, InvoiceDocument | null][]) {
    if (!truth) continue;
    const id = `${c.id}-${kind}`;
    const text = truth.text.join("\n");
    const lines = ex.lineItems.filter((l) => l.documentId === id);
    const doc = ex.documents.find((d) => d.documentId === id);
    s.positions += lines.length;
    s.positionsWithVerifiedEvidence += lines.filter((l) => l.verification === "VERIFIED").length;

    const n = Math.max(truth.lines.length, lines.length);
    for (let i = 0; i < n; i++) {
      const t = truth.lines[i];
      const g = lines[i];
      const where = `${c.id} ${kind} line ${i + 1}`;
      slot(`${where} amount`, "amount", money(t?.totalRappen), g?.amount, text);
      slot(`${where} quantity`, "quantity", t?.quantity ?? null, g?.quantity, text);
      slot(`${where} unit price`, "amount", money(t?.unitPriceRappen), g?.unitPrice, text);
    }
    slot(`${c.id} ${kind} number`, "number", truth.number, doc?.invoice.number, text);
    slot(`${c.id} ${kind} date`, "date", truth.date, doc?.documentDate, text);
    slot(`${c.id} ${kind} subtotal`, "amount", money(truth.netRappen), doc?.invoice.netTotal, text);
    slot(`${c.id} ${kind} VAT rate`, "rate", truth.vat[0] ? (truth.vat[0].rateBp / 100).toString() : null, doc?.invoice.vatRate, text);
    slot(`${c.id} ${kind} VAT amount`, "amount", money(truth.vat[0]?.amountRappen), doc?.invoice.vatAmount, text);
    slot(`${c.id} ${kind} total`, "amount", money(truth.grossRappen), doc?.invoice.grossTotal, text);
  }
  return s;
}

export function addScores(a: ExtractionFieldScore, b: ExtractionFieldScore): ExtractionFieldScore {
  return {
    slots: a.slots + b.slots,
    correct: a.correct + b.correct,
    wrong: a.wrong + b.wrong,
    missing: a.missing + b.missing,
    extra: a.extra + b.extra,
    reported: a.reported + b.reported,
    invented: a.invented + b.invented,
    positions: a.positions + b.positions,
    positionsWithVerifiedEvidence: a.positionsWithVerifiedEvidence + b.positionsWithVerifiedEvidence,
    deviations: [...a.deviations, ...b.deviations],
  };
}

export const emptyScore = (): ExtractionFieldScore => ({ slots: 0, correct: 0, wrong: 0, missing: 0, extra: 0, reported: 0, invented: 0, positions: 0, positionsWithVerifiedEvidence: 0, deviations: [] });

export const precision = (s: ExtractionFieldScore) => (s.correct + s.wrong + s.extra ? s.correct / (s.correct + s.wrong + s.extra) : null);
export const recall = (s: ExtractionFieldScore) => (s.slots ? s.correct / s.slots : null);

/**
 * Stops a paid run before it can exceed its budget: a request may start
 * only if what has been spent plus the most that request can cost (its
 * input estimate plus max_tokens of output, at list price) stays within
 * the limit.
 */
export class BudgetGuard {
  spentUsd = 0;
  constructor(readonly limitUsd: number) {}
  allows(worstCaseUsd: number): boolean {
    return this.spentUsd + worstCaseUsd <= this.limitUsd;
  }
  record(usd: number): void {
    this.spentUsd += usd;
  }
}

/** The printed line of a position that holds its total: the description's line, or the next one (two-line layouts). */
function printedLineOf(lines: string[], description: string, totalRappen: number | null | undefined): string {
  const i = lines.findIndex((t) => t.includes(description));
  if (i < 0) return description;
  const total = money(totalRappen);
  const holds = (t: string | undefined) => !!t && !!total && quoteSupports("amount", total, t);
  return holds(lines[i]) ? lines[i] : holds(lines[i + 1]) ? lines[i + 1] : lines[i];
}

/**
 * The extraction a perfect reader would return for this case: the printed
 * truth, each position quoting its printed line. Checks the measuring chain
 * itself (dry run, tests) — no model involved.
 */
export function oracleExtraction(c: InvoiceCase): import("@/ai/extraction/invoice-extraction").InvoiceExtractionOutput {
  const docs = ([["quote", c.quote], ["invoice", c.invoice]] as [string, InvoiceDocument | null][]).filter((d): d is [string, InvoiceDocument] => d[1] !== null);
  return {
    lineItems: docs.flatMap(([kind, d]) =>
      d.lines.map((l) => ({
        description: l.description,
        amount: money(l.totalRappen) ?? "",
        currency: "CHF",
        documentId: `${c.id}-${kind}`,
        evidence: [{ source: "DOCUMENT" as const, documentId: `${c.id}-${kind}`, quote: printedLineOf(d.text, l.description, l.totalRappen) }],
        quantity: l.quantity ?? "",
        unitPrice: money(l.unitPriceRappen) ?? "",
      })),
    ),
    documents: docs.map(([kind, d]) => ({
      documentId: `${c.id}-${kind}`,
      documentType: d.kind,
      documentDate: d.date,
      invoice: {
        number: d.number,
        netTotal: money(d.netRappen) ?? "",
        vatRate: d.vat[0] ? (d.vat[0].rateBp / 100).toString() : "",
        vatAmount: money(d.vat[0]?.amountRappen) ?? "",
        grossTotal: money(d.grossRappen) ?? "",
      },
    })),
  };
}
