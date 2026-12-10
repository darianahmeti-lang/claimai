import { checkInvoiceArithmetic } from "@/domain/invoice/validate";
import { checkIssuerIdentifiers } from "@/domain/invoice/consistency";
import { compareEstimateWithInvoice, type ComparisonResult } from "@/domain/invoice/compare";
import { formatRappen, parseRappen, parseRateBp } from "@/domain/invoice/money";
import type { AuditFinding, InvoiceData, InvoiceLine } from "@/domain/invoice/types";
import { quoteSupports } from "@/ai/analysis/verify";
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
        totalRappen: parseRappen(li.amount),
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
    // Only if every line the model read was confirmed can the lines be summed
    // against a printed total; otherwise a missed line would look like an error.
    const complete = own.length > 0 && lines.length === own.length;
    const pricing = net === null && complete && rate !== null && vatAmount !== null && gross !== null ? pricingBasis(lines, vatAmount, gross) : null;
    const data: InvoiceData = {
      documentDate: doc.dateVerification === "VERIFIED" ? doc.documentDate : null,
      currency: own[0]?.currency || "CHF",
      lines,
      netRappen: pricing === "NET" ? gross! - vatAmount! : net,
      pricesIncludeVat: pricing === "GROSS",
      // Unknown VAT (no rate confirmed in the text) is not "no VAT".
      vat: rate !== null ? [{ rateBp: rate, amountRappen: vatAmount, ...(pricing === "GROSS" ? { baseRappen: gross } : {}) }] : undefined,
      grossRappen: gross,
    };
    const audit = [
      ...checkInvoiceArithmetic(data).filter((f) => complete || !SUM_RULES.has(f.rule)),
      // UID and IBAN are read from the text by their fixed format, not by the model.
      ...checkIssuerIdentifiers(printedIdentifiers(text)),
    ];
    for (const f of audit) {
      if (f.severity === "INFO") continue;
      const lineEvidence = f.lineIndex !== null ? evidenceOf[f.lineIndex] ?? [] : [];
      const amountLine = f.actualRappen !== null ? rawLines.find((l) => quoteSupports("amount", formatRappen(f.actualRappen!, "").trim(), l)) : undefined;
      const evidence = lineEvidence.length ? lineEvidence : amountLine ? [{ source: "DOCUMENT" as const, documentId: doc.documentId, quote: amountLine.slice(0, 300), found: true }] : [];
      findings.push(finding(f, doc.documentId, evidence));
    }
    auditDocs.push({
      documentId: doc.documentId,
      kind: doc.documentType,
      filename: doc.filename,
      checkedLines: lines.length,
      totalLines: own.length,
      totalsChecked: (net !== null || pricing !== null) && gross !== null && (rate === null || vatAmount !== null),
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
