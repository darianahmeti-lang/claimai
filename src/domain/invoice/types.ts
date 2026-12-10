/** Severity of an invoice-audit finding. Nothing here is a decision: a person checks every finding. */
export type AuditSeverity = "INFO" | "LOW" | "MEDIUM" | "HIGH";

export interface AuditFinding {
  rule: string;
  severity: AuditSeverity;
  /** Index of the invoice line concerned (0-based), if the finding is about one line. */
  lineIndex: number | null;
  expectedRappen: number | null;
  actualRappen: number | null;
  differenceRappen: number | null;
  /** What was found, in German, without judging the claim. */
  message: string;
  /** The next check a handler would do. */
  nextStep: string;
  /** Deterministic arithmetic/check-digit result, not a model's estimate. */
  confidence: "DETERMINISTIC";
}

export interface InvoiceLine {
  position?: string | null;
  description: string;
  /** Decimal quantity as written ("2.5"). */
  quantity?: string | null;
  unit?: string | null;
  unitPriceRappen?: number | null;
  totalRappen?: number | null;
  vatRateBp?: number | null;
}

export interface InvoiceVatLine {
  rateBp: number;
  /** Amount the VAT is computed on; if missing and there is a single rate, the net total. */
  baseRappen?: number | null;
  amountRappen: number | null;
}

export interface InvoiceData {
  documentDate?: string | null;
  currency?: string | null;
  lines: InvoiceLine[];
  /** Line prices include VAT (common on receipts); then lines add up to the gross total. */
  pricesIncludeVat?: boolean;
  netRappen?: number | null;
  /** VAT lines as printed; [] = the invoice shows no VAT; undefined = not known (e.g. not read). */
  vat?: InvoiceVatLine[];
  /** Rounding line as printed (e.g. -0.02 for rounding to 5 Rappen). */
  roundingRappen?: number | null;
  grossRappen?: number | null;
}
