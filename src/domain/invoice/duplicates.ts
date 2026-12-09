import { normalizeIban, normalizeUid } from "@/domain/invoice/identifiers";

/**
 * Fingerprints of an invoice for finding the same invoice submitted again —
 * in the same claim or in another claim of the same tenant. The caller only
 * ever compares fingerprints within one tenant.
 *
 * STRONG: the same payment reference, or the same issuer (UID or IBAN) with
 * the same invoice number — practically always the same invoice.
 * POSSIBLE: the same creditor account, amount and date without a number —
 * worth a look, can be two genuine invoices.
 */
export interface InvoiceIdentity {
  issuerUid?: string | null;
  iban?: string | null;
  invoiceNumber?: string | null;
  paymentReference?: string | null;
  grossRappen?: number | null;
  documentDate?: string | null;
}

export type FingerprintStrength = "STRONG" | "POSSIBLE";

export interface Fingerprint {
  key: string;
  strength: FingerprintStrength;
  reason: string;
}

const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function invoiceFingerprints(inv: InvoiceIdentity): Fingerprint[] {
  const prints: Fingerprint[] = [];
  const ref = inv.paymentReference ? alnum(inv.paymentReference) : "";
  if (ref.length >= 6) prints.push({ key: `REF:${ref}`, strength: "STRONG", reason: "gleiche Zahlungsreferenz" });
  const number = inv.invoiceNumber ? alnum(inv.invoiceNumber) : "";
  const uid = normalizeUid(inv.issuerUid);
  const iban = normalizeIban(inv.iban);
  if (number.length >= 3) {
    if (uid) prints.push({ key: `UIDNR:${uid}:${number}`, strength: "STRONG", reason: "gleicher Rechnungssteller (UID) und gleiche Rechnungsnummer" });
    if (iban) prints.push({ key: `IBANNR:${iban}:${number}`, strength: "STRONG", reason: "gleiches Empfängerkonto und gleiche Rechnungsnummer" });
  }
  if (iban && inv.grossRappen != null && inv.documentDate) {
    prints.push({ key: `IBANAMT:${iban}:${inv.grossRappen}:${inv.documentDate}`, strength: "POSSIBLE", reason: "gleiches Empfängerkonto, gleicher Betrag und gleiches Datum" });
  }
  return prints;
}

export interface DuplicateMatch<T> {
  other: T;
  strength: FingerprintStrength;
  reasons: string[];
}

/** Earlier invoices that share a fingerprint with this one, strongest first. */
export function findDuplicateInvoices<T>(current: InvoiceIdentity, others: { item: T; identity: InvoiceIdentity }[]): DuplicateMatch<T>[] {
  const mine = new Map(invoiceFingerprints(current).map((p) => [p.key, p]));
  const matches: DuplicateMatch<T>[] = [];
  for (const { item, identity } of others) {
    const shared = invoiceFingerprints(identity).filter((p) => mine.has(p.key));
    if (!shared.length) continue;
    matches.push({ other: item, strength: shared.some((p) => p.strength === "STRONG") ? "STRONG" : "POSSIBLE", reasons: [...new Set(shared.map((p) => p.reason))] });
  }
  return matches.sort((a, b) => (a.strength === b.strength ? 0 : a.strength === "STRONG" ? -1 : 1));
}
