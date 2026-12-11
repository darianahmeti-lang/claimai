import { checkInvoiceArithmetic } from "@/domain/invoice/validate";
import { checkIssuerIdentifiers, crossCheckQrBill } from "@/domain/invoice/consistency";
import { parseQrBill } from "@/domain/invoice/qr-bill";
import { compareEstimateWithInvoice, type ComparisonResult } from "@/domain/invoice/compare";
import { formatRappen, parseRappen, parseRateBp } from "@/domain/invoice/money";
import type { AuditFinding, InvoiceData, InvoiceLine } from "@/domain/invoice/types";
import { quoteSupports } from "@/ai/analysis/verify";
import { parseSignedNumbers } from "@/ai/analysis/swiss-formats";
import type { PromptInput } from "@/ai/analysis/prompts";
import type { ClaimAnalysis, Finding, VerifiedEvidence } from "@/ai/analysis/schema";

/**
 * Invoice audit inside the claim analysis: the model reads the invoice
 * details, the deterministic engine (src/domain/invoice) checks them.
 *
 * The engine only ever computes with values that stand in the document as
 * written — a line total whose quote was found and contains it, a unit
 * price or quantity inside that quote, a total or VAT figure that occurs in
 * the document's text. A value the model misread or invented is left out,
 * and the check that needed it is skipped rather than reported. Values read
 * from images only (scans, photos) have no text layer to confirm them, so
 * they are not checked either; the audit says how much it could check.
 */

export interface InvoiceAuditDocument {
  documentId: string;
  kind: "INVOICE" | "QUOTE";
  filename: string | null;
  /** Lines whose total could be confirmed in the text, of all lines the model read. */
  checkedLines: number;
  totalLines: number;
  /** Net, VAT and gross total all confirmed in the text. */
  totalsChecked: boolean;
  /** The invoice's Swiss QR Code, read from the file without AI; null if it has none. */
  qrBill?: {
    valid: boolean;
    iban: string | null;
    isQrIban: boolean;
    amountRappen: number | null;
    currency: string | null;
    reference: string | null;
    creditorName: string | null;
    /** Which printed values it could be compared with (only values confirmed in the text). */
    comparedWith: ("amount" | "account" | "invoiceNumber" | "uid" | "date" | "vat")[];
  } | null;
  findings: AuditFinding[];
}

export interface InvoiceAudit {
  documents: InvoiceAuditDocument[];
  comparison: (ComparisonResult & { quoteDocumentId: string; invoiceDocumentId: string }) | null;
}

/** An invoice above its quote by more than this (per mille) is worth a question. */
export const ESTIMATE_TOLERANCE_PERMILLE = 100;

type Lines = ClaimAnalysis["lineItems"];
type Docs = ClaimAnalysis["documents"];

const SUM_RULES = new Set(["NET_SUM_MISMATCH", "GROSS_SUM_MISMATCH"]);

function numberIn(text: string, value: string): boolean {
  const n = value.trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(n)) return false;
  const variants = [n, n.replace(".", ","), n.replace(",", ".")];
  return variants.some((v) => new RegExp(String.raw`(^|[^\d.,])${v.replace(/[.,]/g, "[.,]")}(?![\d])`).test(text));
}

/** The unit word right after a quantity in a quote ("2.5 h", "18,5 m²"). */
function unitAfter(quote: string, quantity: string): string | null {
  const q = quantity.replace(/[.,]/g, "[.,]");
  const m = new RegExp(String.raw`(?:^|[^\d.,])${q}\s*([A-Za-zÀ-ÿ²³][A-Za-zÀ-ÿ²³.]{0,9})`).exec(quote);
  return m ? m[1].replace(/\.$/, "") : null;
}

export { printedIdentifiers } from "@/domain/invoice/text-identity";
import { printedIdentifiers } from "@/domain/invoice/text-identity";

function rateIn(text: string, rate: string): number | null {
  const bp = parseRateBp(rate);
  if (bp === null) return null;
  for (const m of text.matchAll(/(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g)) if (parseRateBp(m[1]) === bp) return bp;
  return null;
}

/**
 * With no printed subtotal, the confirmed lines say how the invoice is priced,
 * from printed figures only: if they add up exactly to total minus VAT they
 * are net prices (and that sum is the VAT base); if they add up exactly to
 * the total, the VAT is included in them. Anything else stays undecided and
 * nothing is derived — a missed or extra line must not turn into a finding.
 */
function pricingBasis(lines: InvoiceLine[], vatRappen: number, grossRappen: number): "NET" | "GROSS" | null {
  if (!lines.length || lines.some((l) => l.totalRappen == null)) return null;
  const sum = lines.reduce((a, l) => a + (l.totalRappen ?? 0), 0);
  if (vatRappen > 0 && sum === grossRappen - vatRappen) return "NET";
  if (sum === grossRappen) return "GROSS";
  return null;
}

const VAT_LABEL = /\b(MWST|MwSt|Mehrwertsteuer|TVA|IVA|VAT)\b/i;
const TOTAL_LABEL = /\b(total|gesamt|rechnungsbetrag|montant|importo|zu bezahlen|à payer|da pagare)\b/i;
const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g;

/**
 * The VAT lines as printed, read from the text without AI: a line with a VAT
 * label and one rate, its last amount the VAT, an earlier one its base. Only
 * an unambiguous line yields amounts (base above the VAT); otherwise the rate
 * is kept and the amount left unknown, so nothing is checked that was not
 * read for certain. Total lines ("Total inkl. 8.1 % MWST") are not VAT lines.
 */
export function printedVatLines(lines: string[]): { rateBp: number; baseRappen: number | null; amountRappen: number | null }[] {
  const out: { rateBp: number; baseRappen: number | null; amountRappen: number | null }[] = [];
  for (const line of lines) {
    if (!VAT_LABEL.test(line) || TOTAL_LABEL.test(line)) continue;
    const rates = [...line.matchAll(RATE)].map((m) => parseRateBp(m[1])).filter((r): r is number => r !== null);
    if (new Set(rates).size !== 1 || rates[0] === 0) continue; // 0 % (exempt) adds no VAT
    const seen = out.find((v) => v.rateBp === rates[0]);
    if (seen) {
      // The same rate on two lines (e.g. labour and material): which amount counts is unclear, so none does.
      seen.baseRappen = null;
      seen.amountRappen = null;
      continue;
    }
    // Money amounts only (two decimals), each with its printed sign; the rate itself is not one.
    const withoutRate = line.replace(RATE, " ");
    const money = [...withoutRate.matchAll(/\d{1,3}(?:['’ ]\d{3})+[.,]\d{2}(?!\d)|\d+[.,]\d{2}(?!\d)/g)].map(
      (m) => parseSignedNumbers(withoutRate.slice(0, m.index! + m[0].length + 1)).at(-1)!,
    );
    const last = money.at(-1) ?? null;
    const first = money.length > 1 ? money[0] : null;
    const unambiguous = last !== null && (first === null || Math.abs(first) > Math.abs(last));
    out.push({
      rateBp: rates[0],
      baseRappen: unambiguous && first !== null ? Math.round(first * 100) : null,
      amountRappen: unambiguous ? Math.round(last * 100) : null,
    });
  }
  return out;
}

/** A positive amount the model read, printed only with a minus sign (discount line): the printed sign counts. */
function printedSign(rappen: number | null, quotes: string[]): number | null {
  if (rappen === null || rappen <= 0) return rappen;
  const printed = quotes.flatMap((q) => parseSignedNumbers(q)).map((n) => Math.round(n * 100));
  return printed.includes(-rappen) && !printed.includes(rappen) ? -rappen : rappen;
}

const alnum = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * The invoice's QR code against what the invoice prints. Only printed values
 * confirmed in the text take part: a figure the model misread is left out,
 * never compared. A code that is not a valid Swiss QR-bill is reported.
 */
function qrBillAudit(
  payload: string | null,
  ctx: { text: string; doc: Docs[number]; ids: { issuerUid: string | null; iban: string | null }; gross: number | null; rates: number[]; documentDate: string | null },
): { summary: NonNullable<InvoiceAuditDocument["qrBill"]>; findings: AuditFinding[] } | null {
  if (!payload) return null;
  const parsed = parseQrBill(payload);
  if (!parsed.ok) {
    return {
      summary: { valid: false, iban: null, isQrIban: false, amountRappen: null, currency: null, reference: null, creditorName: null, comparedWith: [] },
      findings: [
        {
          rule: "QR_BILL_INVALID",
          severity: "LOW",
          lineIndex: null,
          expectedRappen: null,
          actualRappen: null,
          differenceRappen: null,
          confidence: "DETERMINISTIC",
          message: `Der QR-Code der Rechnung entspricht nicht dem Swiss-QR-Standard: ${parsed.errors[0] ?? "unbekannter Fehler"}`,
          nextStep: "Zahlungsdaten nicht aus diesem QR-Code übernehmen; korrekte QR-Rechnung beim Rechnungssteller anfordern.",
        },
      ],
    };
  }
  const qr = parsed.data;
  const hasChf = /\bCHF\b/.test(ctx.text);
  const hasEur = /\bEUR\b/.test(ctx.text);
  const printedNumber = ctx.doc.invoice.number && alnum(ctx.text).includes(alnum(ctx.doc.invoice.number)) ? ctx.doc.invoice.number : null;
  const printed = {
    issuerUid: ctx.ids.issuerUid,
    iban: ctx.ids.iban,
    invoiceNumber: printedNumber,
    documentDate: ctx.documentDate,
    grossRappen: ctx.gross,
    currency: hasChf !== hasEur ? (hasChf ? "CHF" : "EUR") : null,
    vatRatesBp: ctx.rates,
  };
  const comparedWith: NonNullable<InvoiceAuditDocument["qrBill"]>["comparedWith"] = [];
  if (printed.grossRappen !== null && qr.amountRappen !== null) comparedWith.push("amount");
  if (printed.iban) comparedWith.push("account");
  if (qr.billing?.invoiceNumber && printed.invoiceNumber) comparedWith.push("invoiceNumber");
  if (qr.billing?.uid && printed.issuerUid) comparedWith.push("uid");
  if (qr.billing?.invoiceDate && printed.documentDate) comparedWith.push("date");
  if (qr.billing?.vat.length && printed.vatRatesBp.length) comparedWith.push("vat");
  return {
    summary: { valid: true, iban: qr.iban, isQrIban: qr.isQrIban, amountRappen: qr.amountRappen, currency: qr.currency, reference: qr.reference, creditorName: qr.creditor.name || null, comparedWith },
    findings: crossCheckQrBill(printed, qr),
  };
}

/** The printed line a QR finding refers to (account, UID or invoice number). */
function qrEvidenceLine(rule: string, lines: string[], ids: { issuerUid: string | null; iban: string | null }, number: string): string | undefined {
  const needle = rule === "QR_IBAN_MISMATCH" ? ids.iban : rule === "QR_UID_MISMATCH" ? ids.issuerUid : rule === "QR_INVOICE_NUMBER_MISMATCH" ? number : null;
  return needle ? lines.find((l) => alnum(l).includes(alnum(needle))) : undefined;
}

function finding(f: AuditFinding, documentId: string, evidence: VerifiedEvidence[]): Finding {
  return {
    kind: /MISMATCH/.test(f.rule) ? "INCONSISTENCY" : "ANOMALY",
    code: f.rule,
    description: `${f.message} ${f.nextStep}`,
    severity: f.severity === "INFO" ? "LOW" : f.severity,
    evidence,
    source: "RULES",
    verification: "VERIFIED",
  };
}

export function auditInvoices(lineItems: Lines, documents: Docs, input: PromptInput): { audit: InvoiceAudit; findings: Finding[] } {
  const texts = new Map(input.documents.map((d) => [d.documentId, d.text]));
  const findings: Finding[] = [];
  const auditDocs: InvoiceAuditDocument[] = [];
  const confirmed = new Map<string, InvoiceLine[]>();

  for (const doc of documents) {
    if (doc.documentType !== "INVOICE" && doc.documentType !== "QUOTE") continue;
    const text = texts.get(doc.documentId) ?? "";
    const rawLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const inText = (amount: string) => (amount && quoteSupports("amount", amount, text) ? parseRappen(amount) : null);
    const own = lineItems.filter((li) => li.documentId === doc.documentId);

    const lines: InvoiceLine[] = [];
    const evidenceOf: VerifiedEvidence[][] = [];
    for (const li of own) {
      if (li.verification !== "VERIFIED") continue;
      const found = (li.evidence as VerifiedEvidence[]).filter((e) => e.found);
      const quotes = found.map((e) => e.quote);
      const quantity = li.quantity && quotes.some((q) => numberIn(q, li.quantity)) ? li.quantity.replace(",", ".") : null;
      lines.push({
        description: li.description,
        totalRappen: printedSign(parseRappen(li.amount), quotes),
        quantity,
        // The unit is read from the confirmed quote itself: the word right after the quantity.
        unit: quantity ? quotes.map((q) => unitAfter(q, quantity)).find((u) => u !== null) ?? null : null,
        unitPriceRappen: li.unitPrice && quotes.some((q) => quoteSupports("amount", li.unitPrice, q)) ? parseRappen(li.unitPrice) : null,
      });
      evidenceOf.push(found);
    }
    confirmed.set(doc.documentId, lines);

    const inv = doc.invoice;
    const net = inText(inv.netTotal);
    const vatAmount = inText(inv.vatAmount);
    const gross = inText(inv.grossTotal);
    const rate = inv.vatRate ? rateIn(text, inv.vatRate) : null;
    // Several VAT rates: the model's schema holds one, so the VAT lines are read from the text itself.
    const printedVat = printedVatLines(rawLines);
    const multiRate = printedVat.length > 1;
    // Only if every line the model read was confirmed can the lines be summed
    // against a printed total; otherwise a missed line would look like an error.
    const complete = own.length > 0 && lines.length === own.length;
    const pricing = !multiRate && net === null && complete && rate !== null && vatAmount !== null && gross !== null ? pricingBasis(lines, vatAmount, gross) : null;
    const data: InvoiceData = {
      documentDate: doc.dateVerification === "VERIFIED" ? doc.documentDate : null,
      currency: own[0]?.currency || "CHF",
      lines,
      netRappen: pricing === "NET" ? gross! - vatAmount! : net,
      pricesIncludeVat: pricing === "GROSS",
      // Unknown VAT (no rate confirmed in the text) is not "no VAT".
      vat: multiRate
        ? printedVat
        : rate !== null
          ? [{ rateBp: rate, amountRappen: vatAmount, ...(pricing === "GROSS" ? { baseRappen: gross } : {}) }]
          : undefined,
      grossRappen: gross,
    };
    const ids = printedIdentifiers(text);
    const audit = [
      ...checkInvoiceArithmetic(data).filter((f) => complete || !SUM_RULES.has(f.rule)),
      // UID and IBAN are read from the text by their fixed format, not by the model.
      ...checkIssuerIdentifiers(ids),
    ];
    const qr = doc.documentType === "INVOICE" ? qrBillAudit(input.documents.find((d) => d.documentId === doc.documentId)?.qrBillPayload ?? null, { text, doc, ids, gross, rates: multiRate ? printedVat.map((v) => v.rateBp) : rate !== null ? [rate] : [], documentDate: data.documentDate ?? null }) : null;
    if (qr) audit.push(...qr.findings);
    for (const f of audit) {
      if (f.severity === "INFO") continue;
      const lineEvidence = f.lineIndex !== null ? evidenceOf[f.lineIndex] ?? [] : [];
      // For a QR finding the printed side is the evidence (the QR content is in the message).
      const printedAmount = f.rule.startsWith("QR_") ? f.expectedRappen : f.actualRappen;
      const amountLine = printedAmount !== null ? rawLines.find((l) => quoteSupports("amount", formatRappen(printedAmount, "").trim(), l)) : undefined;
      const printedLine = amountLine ?? (f.rule.startsWith("QR_") ? qrEvidenceLine(f.rule, rawLines, ids, doc.invoice.number) : undefined);
      const evidence = lineEvidence.length ? lineEvidence : printedLine ? [{ source: "DOCUMENT" as const, documentId: doc.documentId, quote: printedLine.slice(0, 300), found: true }] : [];
      findings.push(finding(f, doc.documentId, evidence));
    }
    auditDocs.push({
      documentId: doc.documentId,
      kind: doc.documentType,
      filename: doc.filename,
      checkedLines: lines.length,
      totalLines: own.length,
      totalsChecked: multiRate
        ? net !== null && gross !== null && printedVat.every((v) => v.amountRappen !== null)
        : (net !== null || pricing !== null) && gross !== null && (rate === null || vatAmount !== null),
      qrBill: qr?.summary ?? null,
      findings: audit,
    });
  }

  // Quote against invoice: first quote and first invoice with confirmed lines.
  const quote = auditDocs.find((d) => d.kind === "QUOTE" && (confirmed.get(d.documentId) ?? []).length);
  const invoice = auditDocs.find((d) => d.kind === "INVOICE" && (confirmed.get(d.documentId) ?? []).length);
  let comparison: InvoiceAudit["comparison"] = null;
  if (quote && invoice) {
    const result = compareEstimateWithInvoice(confirmed.get(quote.documentId)!, confirmed.get(invoice.documentId)!);
    comparison = { ...result, quoteDocumentId: quote.documentId, invoiceDocumentId: invoice.documentId };
    const changed = result.rows.filter((r) => ["QUANTITY_CHANGED", "PRICE_CHANGED", "TOTAL_CHANGED", "NEW_IN_INVOICE"].includes(r.outcome));
    for (const r of changed) {
      findings.push({
        kind: "ANOMALY",
        code: `ESTIMATE_${r.outcome}`,
        description: `Gegenüber der Offerte: ${r.message} Begründung beim Rechnungssteller einholen, falls nicht bekannt.`,
        severity: "LOW",
        evidence: [],
        source: "RULES",
        verification: "VERIFIED",
      });
    }
    if (result.deltaPermille !== null && result.deltaPermille > ESTIMATE_TOLERANCE_PERMILLE) {
      findings.push({
        kind: "INCONSISTENCY",
        code: "ESTIMATE_EXCEEDED",
        description: `Die Rechnungspositionen ergeben ${formatRappen(result.invoiceTotalRappen)}, die Offerte ${formatRappen(result.estimateTotalRappen)} (+${(result.deltaPermille / 10).toFixed(1)} %). Mehrkosten über ${ESTIMATE_TOLERANCE_PERMILLE / 10} % gegenüber der Offerte begründen lassen.`,
        severity: "MEDIUM",
        evidence: [],
        source: "RULES",
        verification: "VERIFIED",
      });
    }
  }
  return { audit: { documents: auditDocs, comparison }, findings };
}
