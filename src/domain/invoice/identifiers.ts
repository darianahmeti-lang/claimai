/**
 * Swiss identifiers on invoices, checked by their published check-digit
 * algorithms only (no register lookups, no network):
 * - UID (Unternehmens-Identifikationsnummer, CHE-123.456.789), modulo 11
 * - IBAN (ISO 13616), modulo 97; QR-IBAN by its institution id 30000–31999
 * - QR reference (27 digits), recursive modulo 10
 * - Creditor Reference (ISO 11649, "RF…"), modulo 97
 */

/** "CHE-123.456.788 MWST" → "CHE123456788"; null if it is not shaped like a UID. */
export function normalizeUid(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /CHE[\s-]?(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})/i.exec(text);
  return m ? `CHE${m[1]}${m[2]}${m[3]}` : null;
}

export function isValidUid(text: string | null | undefined): boolean {
  const uid = normalizeUid(text);
  if (!uid) return false;
  const digits = uid.slice(3).split("").map(Number);
  const weights = [5, 4, 3, 2, 7, 6, 5, 4];
  const sum = weights.reduce((s, w, i) => s + w * digits[i], 0);
  const check = 11 - (sum % 11);
  if (check === 10) return false;
  return (check === 11 ? 0 : check) === digits[8];
}

export function formatUid(uid: string): string {
  const n = normalizeUid(uid);
  return n ? `CHE-${n.slice(3, 6)}.${n.slice(6, 9)}.${n.slice(9, 12)}` : uid;
}

export function normalizeIban(text: string | null | undefined): string | null {
  if (!text) return null;
  const s = text.replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s) ? s : null;
}

/** Remainder of a (possibly long) alphanumeric string modulo 97, letters as 10–35. */
function mod97(text: string): number {
  let rest = 0;
  for (const ch of text) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest;
}

/** Check digits for a country code and BBAN (used to build synthetic test data). */
export function ibanCheckDigits(country: string, bban: string): string {
  const rest = mod97(bban.toUpperCase() + country.toUpperCase() + "00");
  return String(98 - rest).padStart(2, "0");
}

export function isValidIban(text: string | null | undefined): boolean {
  const iban = normalizeIban(text);
  if (!iban) return false;
  if ((iban.startsWith("CH") || iban.startsWith("LI")) && iban.length !== 21) return false;
  return mod97(iban.slice(4) + iban.slice(0, 4)) === 1;
}

/** A Swiss/Liechtenstein QR-IBAN: institution id (positions 5–9) between 30000 and 31999. */
export function isQrIban(text: string | null | undefined): boolean {
  const iban = normalizeIban(text);
  if (!iban || !isValidIban(iban) || !(iban.startsWith("CH") || iban.startsWith("LI"))) return false;
  const iid = Number(iban.slice(4, 9));
  return iid >= 30000 && iid <= 31999;
}

const MOD10_TABLE = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];

/** Check digit of a QR reference (recursive modulo 10) for its first 26 digits. */
export function qrReferenceCheckDigit(first26: string): number {
  let carry = 0;
  for (const d of first26) carry = MOD10_TABLE[(carry + Number(d)) % 10];
  return (10 - carry) % 10;
}

export function isValidQrReference(text: string | null | undefined): boolean {
  if (!text) return false;
  const s = text.replace(/\s+/g, "");
  return /^\d{27}$/.test(s) && qrReferenceCheckDigit(s.slice(0, 26)) === Number(s[26]);
}

export function isValidCreditorReference(text: string | null | undefined): boolean {
  if (!text) return false;
  const s = text.replace(/\s+/g, "").toUpperCase();
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(s)) return false;
  return mod97(s.slice(4) + s.slice(0, 4)) === 1;
}
