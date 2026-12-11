/**
 * Recognising the way Swiss claim documents write numbers, dates, places and
 * plates. Used to check that a quoted passage really supports a value
 * (verify.ts), by the rule-based mock provider, and by the benchmark.
 *
 * Deliberately conservative: when a token is ambiguous it is read the way a
 * Swiss document would most likely mean it (1'234.50 / 1’234.50 / 1 234.50 /
 * 1.234,50 / Fr. 980.–).
 */

export const CANTONS: Record<string, string[]> = {
  ZH: ["Zürich", "Zurich", "Zurigo"],
  BE: ["Bern", "Berne", "Berna"],
  LU: ["Luzern", "Lucerne", "Lucerna"],
  UR: ["Uri"],
  SZ: ["Schwyz", "Svitto"],
  OW: ["Obwalden", "Obwald"],
  NW: ["Nidwalden", "Nidwald"],
  GL: ["Glarus", "Glaris", "Glarona"],
  ZG: ["Zug", "Zoug", "Zugo"],
  FR: ["Freiburg", "Fribourg", "Friburgo"],
  SO: ["Solothurn", "Soleure", "Soletta"],
  BS: ["Basel-Stadt", "Bâle-Ville", "Basilea Città"],
  BL: ["Basel-Landschaft", "Bâle-Campagne", "Basilea Campagna"],
  SH: ["Schaffhausen", "Schaffhouse", "Sciaffusa"],
  AR: ["Appenzell Ausserrhoden", "Appenzell Rhodes-Extérieures"],
  AI: ["Appenzell Innerrhoden", "Appenzell Rhodes-Intérieures"],
  SG: ["St. Gallen", "Saint-Gall", "San Gallo"],
  GR: ["Graubünden", "Grisons", "Grigioni"],
  AG: ["Aargau", "Argovie", "Argovia"],
  TG: ["Thurgau", "Thurgovie", "Turgovia"],
  TI: ["Tessin", "Ticino"],
  VD: ["Waadt", "Vaud"],
  VS: ["Wallis", "Valais", "Vallese"],
  NE: ["Neuenburg", "Neuchâtel"],
  GE: ["Genf", "Genève", "Ginevra", "Geneva"],
  JU: ["Jura", "Giura"],
};

const MONTHS: Record<string, number> = {
  januar: 1, jänner: 1, janvier: 1, gennaio: 1, january: 1,
  februar: 2, février: 2, fevrier: 2, febbraio: 2, february: 2,
  märz: 3, maerz: 3, mars: 3, marzo: 3, march: 3,
  april: 4, avril: 4, aprile: 4,
  mai: 5, maggio: 5, may: 5,
  juni: 6, juin: 6, giugno: 6, june: 6,
  juli: 7, juillet: 7, luglio: 7, july: 7,
  august: 8, août: 8, aout: 8, agosto: 8,
  september: 9, septembre: 9, settembre: 9,
  oktober: 10, octobre: 10, ottobre: 10, october: 10,
  november: 11, novembre: 11,
  dezember: 12, décembre: 12, decembre: 12, dicembre: 12, december: 12,
};

/** Lower-cases, unifies apostrophes/dashes/quotes and collapses whitespace. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´ʼ]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** All dates in a text, as YYYY-MM-DD, in order of appearance. */
export function parseDates(text: string): string[] {
  const found: { index: number; value: string }[] = [];
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const v = iso(+m[1], +m[2], +m[3]);
    if (v) found.push({ index: m.index!, value: v });
  }
  for (const m of t.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})\b/g)) {
    const v = iso(+m[3], +m[2], +m[1]);
    if (v) found.push({ index: m.index!, value: v });
  }
  for (const m of t.matchAll(/\b(\d{1,2})\.?\s+([A-Za-zÀ-ÿ]+)\s+(\d{4})\b/g)) {
    const month = MONTHS[m[2].toLowerCase()];
    const v = month ? iso(+m[3], month, +m[1]) : null;
    if (v) found.push({ index: m.index!, value: v });
  }
  for (const m of t.matchAll(/\b([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})\b/g)) {
    const month = MONTHS[m[1].toLowerCase()];
    const v = month ? iso(+m[3], month, +m[2]) : null;
    if (v) found.push({ index: m.index!, value: v });
  }
  return found.sort((a, b) => a.index - b.index).map((f) => f.value);
}

/** Interprets one number token the Swiss way; null if it is not a plausible amount. */
export function parseNumberToken(token: string): number | null {
  let s = token.replace(/[’‘`´ʼ]/g, "'").replace(/\s/g, "").replace(/[.,]-{1,2}$|[.,]–$/, "");
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot > -1 && lastComma > -1) {
    const decimal = lastDot > lastComma ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    s = s.split(thousands).join("").replace(decimal, ".");
  } else if (lastComma > -1) {
    const after = s.length - lastComma - 1;
    s = after === 2 || after === 1 ? s.replace(/,/g, (_m, off) => (off === lastComma ? "." : "")) : s.replace(/,/g, "");
  } else if (lastDot > -1) {
    const after = s.length - lastDot - 1;
    const dots = (s.match(/\./g) ?? []).length;
    if (dots > 1 || after === 3) s = s.replace(/\./g, "");
  }
  s = s.replace(/'/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** All numbers in a text that could be amounts. */
export function parseNumbers(text: string): number[] {
  const out: number[] = [];
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(/\d{1,3}(?:['’ ]\d{3})+(?:[.,]\d{1,2}|[.,]-{1,2}|[.,]–)?|\d+(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?:[.,]-{1,2}|[.,]–)?/g)) {
    const n = parseNumberToken(m[0]);
    if (n !== null) out.push(n);
  }
  return out;
}

/**
 * Numbers with the sign as printed: a minus right before the number or its
 * currency ("-120.00", "CHF -120.00", "– CHF 120.00"), or the trailing minus
 * of Swiss accounting ("120.00-"). "Fr. 120.–" is 120 francs, not negative.
 * A dash between words ("Material - 120.00" with spaces on both sides of a
 * word) is a minus only when it stands directly before the number or currency.
 */
export function parseSignedNumbers(text: string): number[] {
  const out: number[] = [];
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(/\d{1,3}(?:['’ ]\d{3})+(?:[.,]\d{1,2}|[.,]-{1,2}|[.,]–)?|\d+(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?:[.,]-{1,2}|[.,]–)?/g)) {
    const n = parseNumberToken(m[0]);
    if (n === null) continue;
    const before = t.slice(Math.max(0, m.index! - 8), m.index!);
    const after = t.slice(m.index! + m[0].length, m.index! + m[0].length + 1);
    const leading = /(?:^|[\s:(=])[-–−]\s?(?:(?:CHF|SFr\.?|Fr\.|EUR|€)\s?)?$/i.test(before);
    const trailing = /[.,]\d{2}$/.test(m[0]) && /^[-–−]/.test(after);
    out.push(leading || trailing ? -n : n);
  }
  return out;
}

const CURRENCY_PATTERN = /(CHF|SFr\.?|Fr\.|EUR|€|USD|US\$)/i;

export function normalizeCurrency(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const r = raw.trim().toUpperCase();
  if (r === "CHF" || r.startsWith("SFR") || r === "FR.") return "CHF";
  if (r === "EUR" || r === "€") return "EUR";
  if (r === "USD" || r === "US$") return "USD";
  return /^[A-Z]{3}$/.test(r) ? r : null;
}

/** Amounts with an explicit currency in a text: "CHF 1'234.50", "1.234,50 EUR", "Fr. 980.–". */
export function parseCurrencyAmounts(text: string): { amount: number; currency: string; index: number; raw: string }[] {
  const out: { amount: number; currency: string; index: number; raw: string }[] = [];
  const num = String.raw`(\d{1,3}(?:['’ ]\d{3})+(?:[.,]\d{1,2}|[.,]-{1,2}|[.,]–)?|\d+(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?:[.,]-{1,2}|[.,]–)?)`;
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(new RegExp(String.raw`${CURRENCY_PATTERN.source}\s?${num}`, "gi"))) {
    const amount = parseNumberToken(m[2]);
    const currency = normalizeCurrency(m[1]);
    if (amount !== null && currency) out.push({ amount, currency, index: m.index!, raw: m[0] });
  }
  for (const m of t.matchAll(new RegExp(String.raw`${num}\s?(CHF|EUR|€|Fr\.)`, "gi"))) {
    const amount = parseNumberToken(m[1]);
    const currency = normalizeCurrency(m[2]);
    if (amount !== null && currency && !out.some((o) => Math.abs(o.index - m.index!) < 4)) {
      out.push({ amount, currency, index: m.index!, raw: m[0] });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

export function formatAmount(n: number): string {
  return n.toFixed(2);
}

export function amountsEqual(a: string | number | null, b: string | number | null): boolean {
  if (a === null || b === null) return false;
  const x = typeof a === "number" ? a : Number(a);
  const y = typeof b === "number" ? b : Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 0.005;
}

/** Swiss postal codes (4 digits, 1000–9999) in a text. */
export function parsePostalCodes(text: string): string[] {
  return [...text.matchAll(/\b([1-9]\d{3})\s+[A-ZÀ-Ý][\p{L}.'-]+/gu)].map((m) => m[1]);
}

/** Swiss licence plates, normalised to "ZH 123456". */
export function parsePlates(text: string): string[] {
  const codes = Object.keys(CANTONS).join("|");
  return [...text.matchAll(new RegExp(String.raw`\b(${codes})[\s-]?(\d{1,6})\b`, "g"))].map((m) => `${m[1]} ${m[2]}`);
}

/** Canton codes mentioned by code in parentheses, by name, or by plate prefix. */
export function cantonMentions(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\(([A-Z]{2})\)/g)) if (CANTONS[m[1]]) out.add(m[1]);
  const lower = normalizeText(text);
  for (const [code, names] of Object.entries(CANTONS)) {
    if (names.some((n) => new RegExp(String.raw`(kanton|canton|cantone|kantonspolizei|police cantonale|polizia cantonale)\s+(de |du |di |des )?${normalizeText(n)}`).test(lower))) {
      out.add(code);
    }
  }
  for (const p of parsePlates(text)) out.add(p.slice(0, 2));
  return [...out];
}

export function normalizePlate(value: string | null): string | null {
  if (!value) return null;
  const m = /^([A-Z]{2})[\s-]?(\d{1,6})$/.exec(value.trim().toUpperCase());
  return m ? `${m[1]} ${m[2]}` : value.trim().toUpperCase();
}
