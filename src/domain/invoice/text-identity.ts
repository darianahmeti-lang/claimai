import { normalizeIban, normalizeUid } from "@/domain/invoice/identifiers";
import { invoiceFingerprints, type Fingerprint, type InvoiceIdentity } from "@/domain/invoice/duplicates";
import { parseQrBill } from "@/domain/invoice/qr-bill";

/**
 * Identity of an invoice read from its text by fixed formats, without AI:
 * UID (CHE-…), IBAN and the invoice number after an invoice title
 * («Rechnung Nr.», «Facture n°», «Fattura n.»). Quotes are not invoices and
 * get no identity. Used to find the same invoice submitted to another claim
 * even when the file differs (re-scanned, re-exported, renamed).
 */

/** UID and IBAN as printed, found by their format. */
export function printedIdentifiers(text: string): { issuerUid: string | null; iban: string | null } {
  const uid = /CHE[-\s]?\d{3}[.\s]?\d{3}[.\s]?\d{3}/i.exec(text)?.[0] ?? null;
  const iban = /\b(?:CH|LI)\d{2}(?:\s?[0-9A-Z]{4}){4}\s?[0-9A-Z]\b/.exec(text)?.[0] ?? null;
  return { issuerUid: uid && normalizeUid(uid) ? uid : null, iban: iban && normalizeIban(iban) ? iban : null };
}

const QUOTE_TITLE = /\b(?:offerte|kostenvoranschlag|devis|preventivo)\b/i;
const INVOICE_NUMBER =
  /\b(?:rechnung(?:snummer)?|rechnungs-?nr\.?|faktura|facture|fattura)\s*(?:nr\.?|n°|no\.?|n\.|numéro|numero)?\s*:?\s*((?=[A-Z0-9./-]*\d)[A-Z0-9][A-Z0-9./-]{2,})/i;

export function invoiceNumberFromText(text: string): string | null {
  const head = text.slice(0, 2000);
  if (QUOTE_TITLE.test(head) && !/\b(?:rechnung|facture|fattura)\b/i.test(head)) return null;
  return INVOICE_NUMBER.exec(head)?.[1]?.replace(/[./-]+$/, "") ?? null;
}

export function invoiceIdentityFromText(text: string): InvoiceIdentity | null {
  const invoiceNumber = invoiceNumberFromText(text);
  if (!invoiceNumber) return null;
  return { ...printedIdentifiers(text), invoiceNumber };
}

/** Fingerprints of an invoice from its text; [] for anything that is not an identifiable invoice. */
export function invoiceFingerprintsFromText(text: string): Fingerprint[] {
  const identity = invoiceIdentityFromText(text);
  return identity ? invoiceFingerprints(identity) : [];
}

/**
 * Fingerprints from the invoice's Swiss QR Code: payment reference, account,
 * amount and (Swico) invoice number, UID and date. Works for photos and scans
 * too, where there is no text layer to read the invoice number from.
 */
export function invoiceFingerprintsFromQr(payload: string | null | undefined): Fingerprint[] {
  if (!payload) return [];
  const parsed = parseQrBill(payload);
  if (!parsed.ok) return [];
  const qr = parsed.data;
  return invoiceFingerprints({
    iban: qr.iban,
    paymentReference: qr.reference,
    invoiceNumber: qr.billing?.invoiceNumber ?? null,
    issuerUid: qr.billing?.uid ?? null,
    grossRappen: qr.amountRappen,
    documentDate: qr.billing?.invoiceDate ?? null,
  });
}

/** All fingerprints of a document, from its text and its QR code, without duplicates. */
export function documentFingerprints(text: string, qrBillPayload: string | null | undefined): Fingerprint[] {
  const byKey = new Map<string, Fingerprint>();
  for (const f of [...invoiceFingerprintsFromText(text), ...invoiceFingerprintsFromQr(qrBillPayload)]) if (!byKey.has(f.key)) byKey.set(f.key, f);
  return [...byKey.values()];
}

