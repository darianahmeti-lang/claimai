import { parseRappen, parseRateBp } from "@/domain/invoice/money";
import { isQrIban, isValidCreditorReference, isValidIban, isValidQrReference, normalizeIban, normalizeUid } from "@/domain/invoice/identifiers";

/**
 * Swiss QR-bill payload ("Swiss Payment Code", the text inside the Swiss QR
 * Code), read field by field as laid down in the SIX Swiss Implementation
 * Guidelines for the QR-bill (version 2.x, 31 mandatory lines), plus the
 * structured billing information of the Swico syntax (S1) where present.
 *
 * The QR code is the most reliable data on a Swiss invoice: creditor IBAN,
 * amount, currency, reference and — with S1 — invoice number, invoice date,
 * UID and VAT, in machine-readable form. Reading it needs no AI and cannot
 * hallucinate. Decoding the code from an image is a separate step.
 *
 * Before productive use, check against the official SIX and Swico test
 * cases; this implementation is tested against the rules as written here.
 */

export type QrReferenceType = "QRR" | "SCOR" | "NON";

export interface QrBillAddress {
  name: string;
  postalCode: string;
  town: string;
  country: string;
}

export interface QrBillData {
  iban: string;
  isQrIban: boolean;
  creditor: QrBillAddress;
  amountRappen: number | null;
  currency: "CHF" | "EUR";
  debtor: QrBillAddress | null;
  referenceType: QrReferenceType;
  reference: string | null;
  message: string | null;
  billing: SwicoBilling | null;
}

export interface SwicoBilling {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  uid: string | null;
  /** VAT rate(s) in basis points; with a net amount where the S1 data gives one. */
  vat: { rateBp: number; netRappen: number | null }[];
}

export type QrBillResult = { ok: true; data: QrBillData; warnings: string[] } | { ok: false; errors: string[] };

function address(lines: string[], start: number): QrBillAddress | null {
  const [type, name, l1, l2, postalCode, town, country] = lines.slice(start, start + 7);
  if (!type && !name) return null;
  if (type === "K") {
    // Combined address: line 2 holds "postal code town".
    const m = /^(\S+)\s+(.+)$/.exec(l2 ?? "");
    return { name: name ?? "", postalCode: m?.[1] ?? "", town: m?.[2] ?? l2 ?? "", country: country ?? "" };
  }
  void l1;
  return { name: name ?? "", postalCode: postalCode ?? "", town: town ?? "", country: country ?? "" };
}

/** Swico S1 date: YYMMDD → YYYY-MM-DD (a range YYMMDDYYMMDD gives its start). */
function swicoDate(text: string): string | null {
  const m = /^(\d{2})(\d{2})(\d{2})/.exec(text);
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `20${m[1]}-${m[2]}-${m[3]}`;
}

export function parseSwicoS1(text: string | null | undefined): SwicoBilling | null {
  if (!text || !text.startsWith("//S1/")) return null;
  // Values may contain "/" escaped as "\\/"; split only on unescaped slashes.
  const parts = text.slice(5).split(/(?<!\\)\//);
  const tags = new Map<string, string>();
  for (let i = 0; i + 1 < parts.length; i += 2) tags.set(parts[i], parts[i + 1].replace(/\\\//g, "/"));
  const vat: SwicoBilling["vat"] = [];
  for (const item of (tags.get("32") ?? "").split(";").filter(Boolean)) {
    const [rate, net] = item.split(":");
    const rateBp = parseRateBp(rate);
    if (rateBp !== null) vat.push({ rateBp, netRappen: net ? parseRappen(net) : null });
  }
  const uidDigits = tags.get("30");
  return {
    invoiceNumber: tags.get("10") ?? null,
    invoiceDate: tags.has("11") ? swicoDate(tags.get("11")!) : null,
    uid: uidDigits ? normalizeUid(`CHE${uidDigits}`) : null,
    vat,
  };
}

export function parseQrBill(payload: string): QrBillResult {
  const lines = payload.replace(/\r\n?/g, "\n").split("\n");
  const errors: string[] = [];
  const warnings: string[] = [];
  if (lines[0] !== "SPC") return { ok: false, errors: ["Kein Swiss-QR-Code (Kennung «SPC» fehlt)."] };
  if (!/^02\d\d$/.test(lines[1] ?? "")) errors.push(`Nicht unterstützte Version «${lines[1] ?? ""}».`);
  if (lines[2] !== "1") errors.push("Unbekannte Zeichencodierung.");
  if (lines.length < 31 || lines[30] !== "EPD") errors.push("Unvollständiger QR-Code (Abschluss «EPD» fehlt).");
  if (errors.length) return { ok: false, errors };

  const iban = normalizeIban(lines[3]);
  if (!iban || !isValidIban(iban)) errors.push("IBAN ungültig (Prüfziffer).");
  else if (!iban.startsWith("CH") && !iban.startsWith("LI")) errors.push("IBAN ist keine Schweizer oder Liechtensteiner IBAN.");
  const qrIban = iban ? isQrIban(iban) : false;

  const creditor = address(lines, 4);
  if (!creditor?.name || !creditor.country) errors.push("Zahlungsempfänger unvollständig (Name/Land).");
  if (lines.slice(11, 18).some((l) => l.trim() !== "")) warnings.push("Feld «Endgültiger Zahlungsempfänger» ist belegt; es ist zur künftigen Verwendung reserviert.");

  let amountRappen: number | null = null;
  if (lines[18]) {
    amountRappen = /^\d{1,9}\.\d{2}$/.test(lines[18]) ? parseRappen(lines[18]) : null;
    if (amountRappen === null || amountRappen < 1) errors.push(`Betrag «${lines[18]}» ungültig.`);
  }
  const currency = lines[19];
  if (currency !== "CHF" && currency !== "EUR") errors.push(`Währung «${currency}» ist nicht CHF oder EUR.`);

  const referenceType = lines[27] as QrReferenceType;
  const reference = lines[28]?.trim() || null;
  if (referenceType === "QRR") {
    if (!qrIban) errors.push("QR-Referenz ohne QR-IBAN.");
    if (!isValidQrReference(reference)) errors.push("QR-Referenz ungültig (Prüfziffer).");
  } else if (referenceType === "SCOR") {
    if (qrIban) errors.push("Creditor Reference mit QR-IBAN nicht zulässig.");
    if (!isValidCreditorReference(reference)) errors.push("Creditor Reference ungültig (Prüfziffer).");
  } else if (referenceType === "NON") {
    if (qrIban) errors.push("QR-IBAN verlangt eine QR-Referenz.");
    if (reference) errors.push("Referenz angegeben, obwohl Referenztyp «NON».");
  } else errors.push(`Unbekannter Referenztyp «${lines[27] ?? ""}».`);

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    warnings,
    data: {
      iban: iban!,
      isQrIban: qrIban,
      creditor: creditor!,
      amountRappen,
      currency: currency as "CHF" | "EUR",
      debtor: address(lines, 20),
      referenceType,
      reference: reference?.replace(/\s+/g, "") ?? null,
      message: lines[29]?.trim() || null,
      billing: parseSwicoS1(lines[31]?.trim()),
    },
  };
}
