import { checkInvoiceArithmetic } from "@/domain/invoice/validate";
import { checkIssuerIdentifiers, crossCheckQrBill } from "@/domain/invoice/consistency";
import { parseQrBill } from "@/domain/invoice/qr-bill";
import { compareEstimateWithInvoice, type ComparisonOutcome } from "@/domain/invoice/compare";
import { findDuplicateInvoices, type InvoiceIdentity } from "@/domain/invoice/duplicates";
import type { InvoiceData } from "@/domain/invoice/types";
import type { InvoiceCase, InvoiceDocument } from "@/ai/benchmark/invoice-cases";
import type { ClaimAnalysis } from "@/ai/analysis/schema";
import type { CheckContext } from "@/ai/analysis/checks";
import { parseRappen as parseAmount, parseRateBp } from "@/domain/invoice/money";
import { printedIdentifiers } from "@/ai/analysis/invoice-audit";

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

// --- AI extraction run ---------------------------------------------------------


/** The claim a handler would open for this case: the documents as text PDFs. */
export function invoiceCaseContext(c: InvoiceCase): CheckContext {
  const docs = [c.quote, c.invoice].filter((d): d is InvoiceDocument => d !== null);
  return {
    input: {
      claim: {
        claimType: "Haushalt",
        description: c.lang === "de" ? "Wasserschaden, Reparatur gemäss beiliegenden Belegen." : c.lang === "fr" ? "Dégât d'eau, réparation selon justificatifs joints." : "Danno d'acqua, riparazione secondo i giustificativi allegati.",
        amountCents: c.invoice.grossRappen,
        currency: "CHF",
        incidentDate: "2026-01-02T00:00:00.000Z",
        location: null,
      },
      policy: null,
      documents: docs.map((d, i) => ({
        documentId: `${c.id}-${d.kind === "QUOTE" ? "quote" : "invoice"}`,
        filename: `${d.kind === "QUOTE" ? "offerte" : "rechnung"}-${i + 1}.pdf`,
        mimeType: "application/pdf",
        text: d.text.join("\n"),
        images: [],
        truncated: false,
      })),
    },
    reportedAt: new Date("2026-01-03T09:00:00Z"),
    now: new Date("2026-12-01T12:00:00Z"),
    policy: null,
    duplicatesInOtherClaims: [],
    duplicatesWithinClaim: [],
    skippedDocuments: [],
  };
}

export interface ExtractionScore {
  fields: number;
  correct: number;
}

/** Audit result and extraction accuracy of an analysis of this case. */
export function auditFromAnalysis(c: InvoiceCase, analysis: Pick<ClaimAnalysis, "invoiceAudit" | "documents" | "lineItems">): { run: AuditRun; extraction: ExtractionScore } {
  const id = (kind: "quote" | "invoice") => `${c.id}-${kind}`;
  const audit = analysis.invoiceAudit;
  const docAudit = (kind: "quote" | "invoice") => audit?.documents.find((d) => d.documentId === id(kind));
  const doc = (kind: "quote" | "invoice") => analysis.documents.find((d) => d.documentId === id(kind));

  // The QR code is read by a decoder, not the model: check its data against what the model read as printed.
  const inv = doc("invoice");
  const invoiceRules = (docAudit("invoice")?.findings ?? []).map((f) => f.rule);
  const qr = c.invoice.qrPayload ? parseQrBill(c.invoice.qrPayload) : null;
  if (qr?.ok && inv) {
    const text = c.invoice.text.join("\n");
    const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const printed = (v: string) => (v && alnum(text).includes(alnum(v)) ? v : null);
    const ids = printedIdentifiers(text);
    invoiceRules.push(
      ...crossCheckQrBill(
        {
          issuerUid: ids.issuerUid,
          iban: ids.iban,
          invoiceNumber: printed(inv.invoice.number),
          documentDate: inv.dateVerification === "VERIFIED" ? inv.documentDate : null,
          grossRappen: parseAmount(inv.invoice.grossTotal),
          currency: "CHF",
          vatRatesBp: inv.invoice.vatRate ? [parseRateBp(inv.invoice.vatRate)].filter((x): x is number => x !== null) : [],
        },
        qr.data,
      ).map((f) => f.rule),
    );
  }
  const printedIds = printedIdentifiers(c.invoice.text.join("\n"));
  const identity: InvoiceIdentity = {
    issuerUid: printedIds.issuerUid,
    iban: printedIds.iban,
    invoiceNumber: inv?.invoice.number || null,
    paymentReference: qr?.ok ? qr.data.reference : null,
    grossRappen: inv ? parseAmount(inv.invoice.grossTotal) : null,
    documentDate: inv?.documentDate ?? null,
  };
  const duplicates = findDuplicateInvoices(identity, c.otherInvoices.map((o) => ({ item: o.claimNumber, identity: o.identity })));

  // Extraction accuracy: every printed figure of the invoice (and quote) against the truth.
  let fields = 0;
  let correct = 0;
  const cmp = (truth: number | string | null | undefined, got: number | string | null | undefined) => {
    if (truth === null || truth === undefined) return;
    fields++;
    if (got !== null && got !== undefined && String(truth) === String(got)) correct++;
  };
  for (const kind of ["quote", "invoice"] as const) {
    const truthDoc = kind === "quote" ? c.quote : c.invoice;
    const got = doc(kind);
    if (!truthDoc) continue;
    const gotLines = analysis.lineItems.filter((l) => l.documentId === id(kind));
    truthDoc.lines.forEach((tl, i) => {
      const gl = gotLines[i];
      cmp(tl.totalRappen, gl ? parseAmount(gl.amount) : null);
      cmp(tl.quantity ? Number(tl.quantity) : null, gl?.quantity ? Number(gl.quantity.replace(",", ".")) : null);
      cmp(tl.unitPriceRappen, gl?.unitPrice ? parseAmount(gl.unitPrice) : null);
    });
    cmp(truthDoc.netRappen, got ? parseAmount(got.invoice.netTotal) : null);
    cmp(truthDoc.vat[0]?.amountRappen, got ? parseAmount(got.invoice.vatAmount) : null);
    cmp(truthDoc.grossRappen, got ? parseAmount(got.invoice.grossTotal) : null);
    cmp(truthDoc.number, got?.invoice.number || null);
  }

  return {
    run: {
      invoiceRules: invoiceRules.sort(),
      quoteRules: (docAudit("quote")?.findings ?? []).map((f) => f.rule).sort(),
      comparison: c.quote ? (audit?.comparison?.rows.map((r) => r.outcome).sort() ?? []) : null,
      duplicate: duplicates[0]?.strength ?? null,
    },
    extraction: { fields, correct },
  };
}
