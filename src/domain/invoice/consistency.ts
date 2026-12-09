import { formatRappen, formatRateBp } from "@/domain/invoice/money";
import { formatUid, isValidIban, isValidUid, normalizeIban, normalizeUid } from "@/domain/invoice/identifiers";
import type { QrBillData } from "@/domain/invoice/qr-bill";
import type { AuditFinding, AuditSeverity } from "@/domain/invoice/types";

/**
 * Consistency of what an invoice prints with its own identifiers and with
 * the data in its Swiss QR Code. The QR code is what the bank pays from;
 * an amount, account or UID that differs from the printed invoice is a
 * concrete, provable point to check — never a judgement of the claim.
 */
export interface PrintedInvoice {
  issuerUid?: string | null;
  iban?: string | null;
  invoiceNumber?: string | null;
  documentDate?: string | null;
  grossRappen?: number | null;
  currency?: string | null;
  vatRatesBp?: number[];
}

function finding(rule: string, severity: AuditSeverity, message: string, nextStep: string, extra: Partial<AuditFinding> = {}): AuditFinding {
  return { rule, severity, lineIndex: null, expectedRappen: null, actualRappen: null, differenceRappen: null, confidence: "DETERMINISTIC", message, nextStep, ...extra };
}

/** Check digits of the identifiers printed on the invoice. */
export function checkIssuerIdentifiers(inv: PrintedInvoice): AuditFinding[] {
  const out: AuditFinding[] = [];
  if (inv.issuerUid && normalizeUid(inv.issuerUid) && !isValidUid(inv.issuerUid)) {
    out.push(finding("UID_INVALID", "LOW", `Die UID ${formatUid(inv.issuerUid)} hat eine ungültige Prüfziffer.`, "UID des Rechnungsstellers im UID-Register (uid.admin.ch) prüfen."));
  }
  if (inv.iban && !isValidIban(inv.iban)) {
    out.push(finding("IBAN_INVALID", "MEDIUM", `Die IBAN ${inv.iban} hat eine ungültige Prüfziffer.`, "Zahlungsverbindung beim Rechnungssteller bestätigen lassen."));
  }
  return out;
}

/** Printed invoice against the data of its QR code. */
export function crossCheckQrBill(inv: PrintedInvoice, qr: QrBillData): AuditFinding[] {
  const out: AuditFinding[] = [];
  const currency = inv.currency ?? qr.currency;
  if (inv.grossRappen != null && qr.amountRappen != null && inv.grossRappen !== qr.amountRappen) {
    out.push(
      finding(
        "QR_AMOUNT_MISMATCH",
        "MEDIUM",
        `Der QR-Code verlangt ${formatRappen(qr.amountRappen, qr.currency)}, die Rechnung weist ${formatRappen(inv.grossRappen, currency)} aus.`,
        "Massgebenden Betrag beim Rechnungssteller klären, bevor eine Zahlung ausgelöst wird.",
        { expectedRappen: inv.grossRappen, actualRappen: qr.amountRappen, differenceRappen: qr.amountRappen - inv.grossRappen },
      ),
    );
  }
  if (inv.currency && inv.currency !== qr.currency) {
    out.push(finding("QR_CURRENCY_MISMATCH", "MEDIUM", `Währung im QR-Code ${qr.currency}, auf der Rechnung ${inv.currency}.`, "Währung beim Rechnungssteller klären."));
  }
  const printedIban = normalizeIban(inv.iban);
  if (printedIban && printedIban !== qr.iban) {
    out.push(finding("QR_IBAN_MISMATCH", "HIGH", `Das Konto im QR-Code (${qr.iban}) ist nicht das auf der Rechnung gedruckte (${printedIban}).`, "Zahlungsverbindung direkt beim Rechnungssteller verifizieren (bekannte Kontaktangaben, nicht die der Rechnung)."));
  }
  const billing = qr.billing;
  if (billing) {
    const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (inv.invoiceNumber && billing.invoiceNumber && alnum(inv.invoiceNumber) !== alnum(billing.invoiceNumber)) {
      out.push(finding("QR_INVOICE_NUMBER_MISMATCH", "LOW", `Rechnungsnummer im QR-Code «${billing.invoiceNumber}», auf der Rechnung «${inv.invoiceNumber}».`, "Prüfen, ob QR-Code und Rechnung zusammengehören."));
    }
    const printedUid = normalizeUid(inv.issuerUid);
    if (printedUid && billing.uid && printedUid !== billing.uid) {
      out.push(finding("QR_UID_MISMATCH", "MEDIUM", `UID im QR-Code ${formatUid(billing.uid)}, auf der Rechnung ${formatUid(printedUid)}.`, "Rechnungssteller und UID im UID-Register prüfen."));
    }
    if (inv.documentDate && billing.invoiceDate && inv.documentDate !== billing.invoiceDate) {
      out.push(finding("QR_DATE_MISMATCH", "LOW", `Rechnungsdatum im QR-Code ${billing.invoiceDate}, auf der Rechnung ${inv.documentDate}.`, "Prüfen, ob QR-Code und Rechnung zusammengehören."));
    }
    const qrRates = billing.vat.map((v) => v.rateBp).sort();
    const printedRates = [...(inv.vatRatesBp ?? [])].sort();
    if (qrRates.length && printedRates.length && qrRates.join() !== printedRates.join()) {
      out.push(finding("QR_VAT_MISMATCH", "LOW", `MWST im QR-Code ${qrRates.map(formatRateBp).join(", ")}, auf der Rechnung ${printedRates.map(formatRateBp).join(", ")}.`, "MWST-Ausweis beim Rechnungssteller klären."));
    }
  }
  return out;
}
