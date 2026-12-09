import { checkInvoiceArithmetic } from "@/domain/invoice/validate";
import { checkIssuerIdentifiers, crossCheckQrBill } from "@/domain/invoice/consistency";
import { parseQrBill } from "@/domain/invoice/qr-bill";
import { compareEstimateWithInvoice, type ComparisonOutcome } from "@/domain/invoice/compare";
import { findDuplicateInvoices, type InvoiceIdentity } from "@/domain/invoice/duplicates";
import type { InvoiceData } from "@/domain/invoice/types";
import type { InvoiceCase, InvoiceDocument } from "@/ai/benchmark/invoice-cases";

/**
 * Runs the invoice audit on one case and scores it against the case's
 * expectations. The input documents are either the case's own structured
 * data (rule benchmark: does every built-in error produce exactly its
 * finding?) or what an extraction (AI) read from the printed text.
 */
export interface AuditRun {
  invoiceRules: string[];
  quoteRules: string[];
  comparison: ComparisonOutcome[] | null;
  duplicate: "STRONG" | "POSSIBLE" | null;
}

export function toInvoiceData(doc: InvoiceDocument): InvoiceData {
  return { documentDate: doc.date, currency: doc.currency, lines: doc.lines, netRappen: doc.netRappen, vat: doc.vat, grossRappen: doc.grossRappen };
}

export function identityOf(doc: InvoiceDocument): InvoiceIdentity {
  const qr = doc.qrPayload ? parseQrBill(doc.qrPayload) : null;
  return {
    issuerUid: doc.issuer.uid,
    iban: doc.issuer.iban,
    invoiceNumber: doc.number,
    paymentReference: qr?.ok ? qr.data.reference : null,
    grossRappen: doc.grossRappen,
    documentDate: doc.date,
  };
}

export function runInvoiceAudit(c: InvoiceCase, invoice: InvoiceDocument, quote: InvoiceDocument | null): AuditRun {
  const rules = (doc: InvoiceDocument) => {
    const found = [...checkInvoiceArithmetic(toInvoiceData(doc)), ...checkIssuerIdentifiers({ issuerUid: doc.issuer.uid, iban: doc.issuer.iban })];
    const qr = doc.qrPayload ? parseQrBill(doc.qrPayload) : null;
    if (qr?.ok) {
      found.push(
        ...crossCheckQrBill(
          { issuerUid: doc.issuer.uid, iban: doc.issuer.iban, invoiceNumber: doc.number, documentDate: doc.date, grossRappen: doc.grossRappen, currency: doc.currency, vatRatesBp: doc.vat.map((v) => v.rateBp) },
          qr.data,
        ),
      );
    }
    return found.map((f) => f.rule).sort();
  };
  const duplicates = findDuplicateInvoices(identityOf(invoice), c.otherInvoices.map((o) => ({ item: o.claimNumber, identity: o.identity })));
  return {
    invoiceRules: rules(invoice),
    quoteRules: quote ? rules(quote) : [],
    comparison: quote ? compareEstimateWithInvoice(quote.lines, invoice.lines).rows.map((r) => r.outcome).sort() : null,
    duplicate: duplicates[0]?.strength ?? null,
  };
}

export interface RuleScore {
  rule: string;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

export interface InvoiceBenchmarkSummary {
  cases: number;
  rules: RuleScore[];
  precision: number | null;
  recall: number | null;
  /** Cases expected to raise nothing that raised something (INFO included). */
  falseAlarmCases: string[];
  comparisonCasesExact: number;
  comparisonCases: number;
  duplicatesFound: number;
  duplicatesExpected: number;
  duplicateFalseAlarms: number;
  failedCases: string[];
}

function multisetDiff(expected: string[], actual: string[]) {
  const rest = [...actual];
  let tp = 0;
  const fn: string[] = [];
  for (const e of expected) {
    const i = rest.indexOf(e);
    if (i >= 0) {
      tp++;
      rest.splice(i, 1);
    } else fn.push(e);
  }
  return { tp, fn, fp: rest };
}

export function scoreInvoiceBenchmark(results: { c: InvoiceCase; run: AuditRun }[]): InvoiceBenchmarkSummary {
  const per = new Map<string, RuleScore>();
  const score = (rule: string) => per.get(rule) ?? per.set(rule, { rule, truePositives: 0, falsePositives: 0, falseNegatives: 0 }).get(rule)!;
  const falseAlarmCases: string[] = [];
  const failedCases: string[] = [];
  let comparisonCases = 0;
  let comparisonCasesExact = 0;
  let duplicatesFound = 0;
  let duplicatesExpected = 0;
  let duplicateFalseAlarms = 0;
  for (const { c, run } of results) {
    const actual = [...run.invoiceRules, ...run.quoteRules];
    const d = multisetDiff(c.expected.invoiceRules, actual);
    for (const r of c.expected.invoiceRules) if (!d.fn.includes(r)) score(r).truePositives++;
    for (const r of d.fn) score(r).falseNegatives++;
    for (const r of d.fp) score(r).falsePositives++;
    if (!c.expected.invoiceRules.length && actual.length) falseAlarmCases.push(c.id);
    let ok = d.fn.length === 0 && d.fp.length === 0;
    if (c.expected.comparison) {
      comparisonCases++;
      const exact = JSON.stringify(c.expected.comparison) === JSON.stringify(run.comparison);
      if (exact) comparisonCasesExact++;
      ok &&= exact;
    }
    if (c.expected.duplicate) duplicatesExpected++;
    if (c.expected.duplicate && run.duplicate === c.expected.duplicate) duplicatesFound++;
    if (!c.expected.duplicate && run.duplicate) duplicateFalseAlarms++;
    ok &&= (c.expected.duplicate ?? null) === (run.duplicate === "POSSIBLE" ? null : run.duplicate);
    if (!ok) failedCases.push(c.id);
  }
  const rules = [...per.values()].sort((a, b) => a.rule.localeCompare(b.rule));
  const tp = rules.reduce((s, r) => s + r.truePositives, 0);
  const fp = rules.reduce((s, r) => s + r.falsePositives, 0);
  const fn = rules.reduce((s, r) => s + r.falseNegatives, 0);
  return {
    cases: results.length,
    rules,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    falseAlarmCases,
    comparisonCasesExact,
    comparisonCases,
    duplicatesFound,
    duplicatesExpected,
    duplicateFalseAlarms,
    failedCases,
  };
}
