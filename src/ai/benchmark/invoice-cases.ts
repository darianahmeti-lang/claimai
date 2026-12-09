import { ibanCheckDigits, qrReferenceCheckDigit } from "@/domain/invoice/identifiers";
import { formatRappen, lineAmountRappen, parseQuantityMilli, percentOfRappen, roundTo5Rappen } from "@/domain/invoice/money";
import type { ComparisonOutcome } from "@/domain/invoice/compare";
import type { InvoiceIdentity } from "@/domain/invoice/duplicates";
import type { InvoiceLine, InvoiceVatLine } from "@/domain/invoice/types";

/**
 * Synthetic Swiss repair invoices and quotes with built-in errors and the
 * findings they must produce. Everything is invented: companies are
 * «Beispiel/Muster» firms, UIDs, QR-IBANs and references are generated with
 * valid check digits, addresses are real Swiss towns only.
 *
 * Every built-in error has an explicit expectation; clean cases expect
 * nothing. Expectations come from how a case is built, never from running
 * the engine.
 */

export type Lang = "de" | "fr" | "it";

export const INVOICE_VARIANTS = [
  "clean",
  "cash-rounding",
  "line-total-error",
  "net-sum-error",
  "vat-amount-error",
  "vat-rate-old",
  "gross-error",
  "duplicate-line",
  "uid-invalid",
  "qr-amount-mismatch",
  "qr-iban-mismatch",
  "estimate-unchanged",
  "estimate-reworded",
  "estimate-quantity",
  "estimate-price",
  "estimate-new-item",
  "estimate-removed-item",
  "duplicate-invoice",
] as const;
export type InvoiceVariant = (typeof INVOICE_VARIANTS)[number];

export interface InvoiceDocument {
  kind: "INVOICE" | "QUOTE";
  issuer: { name: string; plz: string; town: string; uid: string; iban: string };
  number: string;
  date: string;
  currency: "CHF";
  lines: InvoiceLine[];
  netRappen: number;
  vat: InvoiceVatLine[];
  grossRappen: number;
  /** Payload of the Swiss QR Code (invoices only). */
  qrPayload: string | null;
  /** The document as printed, line by line (for the AI extraction benchmark). */
  text: string[];
}

export interface InvoiceCase {
  id: string;
  lang: Lang;
  trade: string;
  variant: InvoiceVariant;
  quote: InvoiceDocument | null;
  invoice: InvoiceDocument;
  /** Invoices already held in other claims of the same tenant. */
  otherInvoices: { claimNumber: string; identity: InvoiceIdentity }[];
  expected: {
    /** Rule codes the invoice must raise (multiset, sorted). */
    invoiceRules: string[];
    /** Outcomes of the quote comparison (multiset, sorted), null without a quote. */
    comparison: ComparisonOutcome[] | null;
    duplicate: "STRONG" | null;
  };
}

interface Item {
  text: Record<Lang, string>;
  /** Same work, worded differently, sharing the key words (as invoices do). */
  alt: Record<Lang, string>;
  unit: Record<Lang, string>;
  priceRappen: number;
  qty: string[];
}

const T = (de: string, fr: string, it: string): Record<Lang, string> => ({ de, fr, it });
const H = T("h", "h", "h");
const STK = T("Stk", "pce", "pz");
const M2 = T("m²", "m²", "m²");
const PSCH = T("psch", "forfait", "forfait");
const TAG = T("Tag", "jour", "giorno");

const TRADES: { key: string; company: string; items: Item[] }[] = [
  {
    key: "sanitaer",
    company: "Sanitär Beispiel AG",
    items: [
      { text: T("Zulaufschlauch Spülmaschine ersetzen", "Remplacement tuyau d'arrivée lave-vaisselle", "Sostituzione tubo alimentazione lavastoviglie"), alt: T("Ersatz Zulaufschlauch Spülmaschine", "Tuyau d'arrivée lave-vaisselle, remplacement", "Tubo alimentazione lavastoviglie, sostituzione"), unit: STK, priceRappen: 8500, qty: ["1"] },
      { text: T("Arbeit Sanitärmonteur", "Main-d'œuvre installateur sanitaire", "Manodopera installatore sanitario"), alt: T("Arbeitszeit Sanitärmonteur", "Installateur sanitaire, main-d'œuvre", "Installatore sanitario, manodopera"), unit: H, priceRappen: 11500, qty: ["1.5", "2.5", "3"] },
      { text: T("Bautrockner Miete", "Location déshumidificateur de chantier", "Noleggio deumidificatore da cantiere"), alt: T("Miete Bautrockner", "Déshumidificateur de chantier, location", "Deumidificatore da cantiere, noleggio"), unit: TAG, priceRappen: 9000, qty: ["3", "5", "7"] },
      { text: T("Kleinmaterial Sanitär", "Petit matériel sanitaire", "Materiale minuto sanitario"), alt: T("Sanitär Kleinmaterial", "Matériel sanitaire, petit", "Materiale sanitario minuto"), unit: PSCH, priceRappen: 2500, qty: ["1"] },
    ],
  },
  {
    key: "maler",
    company: "Malerei Muster GmbH",
    items: [
      { text: T("Malerarbeiten Wand Küche", "Travaux de peinture mur cuisine", "Lavori di pittura parete cucina"), alt: T("Wand Küche Malerarbeiten", "Peinture mur cuisine, travaux", "Pittura parete cucina, lavori"), unit: M2, priceRappen: 2800, qty: ["12", "18.5", "24"] },
      { text: T("Abdeckarbeiten und Schutz", "Travaux de protection et couverture", "Lavori di protezione e copertura"), alt: T("Schutz und Abdeckarbeiten", "Couverture et protection, travaux", "Copertura e protezione, lavori"), unit: PSCH, priceRappen: 18000, qty: ["1"] },
      { text: T("Grundierung Wand", "Couche de fond mur", "Mano di fondo parete"), alt: T("Wand Grundierung", "Mur, couche de fond", "Parete, mano di fondo"), unit: M2, priceRappen: 900, qty: ["12", "18.5", "24"] },
      { text: T("Arbeit Maler", "Main-d'œuvre peintre", "Manodopera pittore"), alt: T("Arbeitszeit Maler", "Peintre, main-d'œuvre", "Pittore, manodopera"), unit: H, priceRappen: 9500, qty: ["2", "4"] },
    ],
  },
  {
    key: "glas",
    company: "Glas Beispiel AG",
    items: [
      { text: T("Isolierglas Fenster Wohnzimmer ersetzen", "Remplacement vitrage isolant fenêtre séjour", "Sostituzione vetro isolante finestra soggiorno"), alt: T("Ersatz Isolierglas Fenster Wohnzimmer", "Vitrage isolant fenêtre séjour, remplacement", "Vetro isolante finestra soggiorno, sostituzione"), unit: M2, priceRappen: 42000, qty: ["1.2", "1.8", "2.4"] },
      { text: T("Montage Glaser", "Pose vitrier", "Posa vetraio"), alt: T("Glaser Montage", "Vitrier, pose", "Vetraio, posa"), unit: H, priceRappen: 10500, qty: ["1.5", "2"] },
      { text: T("Entsorgung Altglas", "Élimination ancien verre", "Smaltimento vetro vecchio"), alt: T("Altglas Entsorgung", "Ancien verre, élimination", "Vetro vecchio, smaltimento"), unit: PSCH, priceRappen: 3500, qty: ["1"] },
      { text: T("Fahrspesen", "Frais de déplacement", "Spese di trasferta"), alt: T("Fahrspesen Pauschale", "Frais de déplacement forfaitaires", "Spese di trasferta forfettarie"), unit: PSCH, priceRappen: 4500, qty: ["1"] },
    ],
  },
  {
    key: "schreiner",
    company: "Schreinerei Muster AG",
    items: [
      { text: T("Küchenfront Unterschrank ersetzen", "Remplacement façade meuble bas cuisine", "Sostituzione frontale mobile basso cucina"), alt: T("Ersatz Küchenfront Unterschrank", "Façade meuble bas cuisine, remplacement", "Frontale mobile basso cucina, sostituzione"), unit: STK, priceRappen: 38000, qty: ["1", "2", "3"] },
      { text: T("Arbeit Schreiner", "Main-d'œuvre menuisier", "Manodopera falegname"), alt: T("Arbeitszeit Schreiner", "Menuisier, main-d'œuvre", "Falegname, manodopera"), unit: H, priceRappen: 10000, qty: ["2", "3.5"] },
      { text: T("Beschläge Scharniere", "Ferrures charnières", "Ferramenta cerniere"), alt: T("Scharniere Beschläge", "Charnières, ferrures", "Cerniere, ferramenta"), unit: STK, priceRappen: 1800, qty: ["2", "4", "6"] },
      { text: T("Sockelleiste ersetzen", "Remplacement plinthe", "Sostituzione zoccolino"), alt: T("Ersatz Sockelleiste", "Plinthe, remplacement", "Zoccolino, sostituzione"), unit: STK, priceRappen: 6500, qty: ["1", "2"] },
    ],
  },
];

const PLACES: { plz: string; town: string; lang: Lang }[] = [
  { plz: "8400", town: "Winterthur", lang: "de" },
  { plz: "3011", town: "Bern", lang: "de" },
  { plz: "6003", town: "Luzern", lang: "de" },
  { plz: "9000", town: "St. Gallen", lang: "de" },
  { plz: "1003", town: "Lausanne", lang: "fr" },
  { plz: "1950", town: "Sion", lang: "fr" },
  { plz: "2000", town: "Neuchâtel", lang: "fr" },
  { plz: "6900", town: "Lugano", lang: "it" },
  { plz: "6500", town: "Bellinzona", lang: "it" },
];

const L = {
  de: { invoice: "Rechnung", quote: "Offerte", no: "Nr.", of: "vom", uid: "MWST-Nr.", iban: "IBAN", net: "Zwischensumme", vat: "MWST", rounding: "Rundung", total: "Total", at: "à" },
  fr: { invoice: "Facture", quote: "Devis", no: "n°", of: "du", uid: "N° TVA", iban: "IBAN", net: "Sous-total", vat: "TVA", rounding: "Arrondi", total: "Total TTC", at: "à" },
  it: { invoice: "Fattura", quote: "Preventivo", no: "n.", of: "del", uid: "N. IVA", iban: "IBAN", net: "Subtotale", vat: "IVA", rounding: "Arrotondamento", total: "Totale", at: "a" },
} as const;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function swissDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

export function generateInvoiceCases(count = 36, seed = 20261209): InvoiceCase[] {
  const rnd = mulberry32(seed);
  const int = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));
  const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
  const digits = (n: number) => Array.from({ length: n }, () => String(int(0, 9))).join("");

  const validUid = (): string => {
    for (;;) {
      const d = digits(8);
      const weights = [5, 4, 3, 2, 7, 6, 5, 4];
      const sum = d.split("").reduce((s, c, i) => s + Number(c) * weights[i], 0);
      const check = 11 - (sum % 11);
      if (check === 10 || d[0] === "0") continue;
      return `CHE-${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}${check === 11 ? 0 : check}`;
    }
  };
  const qrIban = (): string => {
    const bban = `${int(30000, 31999)}${digits(12)}`;
    return `CH${ibanCheckDigits("CH", bban)}${bban}`;
  };
  const qrReference = (): string => {
    const first = digits(26);
    return `${first}${qrReferenceCheckDigit(first)}`;
  };

  const cases: InvoiceCase[] = [];
  for (let i = 0; i < count; i++) {
    const variant = INVOICE_VARIANTS[i % INVOICE_VARIANTS.length];
    const place = pick(PLACES);
    const lang = place.lang;
    const t = L[lang];
    const trade = TRADES[i % TRADES.length];
    const issuer = { name: trade.company, plz: place.plz, town: place.town, uid: validUid(), iban: qrIban() };
    const invoiceDate = `2026-${String(int(2, 10)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}`;
    const quoteDate = `2026-01-${String(int(5, 28)).padStart(2, "0")}`;
    const number = `${invoiceDate.slice(0, 4)}-${int(100, 999)}`;

    const chosen = [...trade.items].sort(() => rnd() - 0.5).slice(0, 3);
    const lineOf = (item: Item, qty: string, alt = false, price = item.priceRappen): InvoiceLine => ({
      description: alt ? item.alt[lang] : item.text[lang],
      quantity: qty,
      unit: item.unit[lang],
      unitPriceRappen: price,
      totalRappen: lineAmountRappen(parseQuantityMilli(qty)!, price),
    });
    const quoteQty = chosen.map((it) => pick(it.qty));
    const quoteLines = chosen.map((it, k) => lineOf(it, quoteQty[k]));
    const isEstimate = variant.startsWith("estimate-");
    let invoiceLines = chosen.map((it, k) => lineOf(it, quoteQty[k], variant === "estimate-reworded"));
    const comparison: ComparisonOutcome[] = chosen.map(() => "UNCHANGED");
    const k = int(0, chosen.length - 1);
    if (variant === "estimate-quantity") {
      const more = String(Number(quoteQty[k]) + (quoteQty[k].includes(".") ? 1.5 : 2));
      invoiceLines[k] = lineOf(chosen[k], more);
      comparison[k] = "QUANTITY_CHANGED";
    }
    if (variant === "estimate-price") {
      invoiceLines[k] = lineOf(chosen[k], quoteQty[k], false, Math.round(chosen[k].priceRappen * 1.15));
      comparison[k] = "PRICE_CHANGED";
    }
    if (variant === "estimate-new-item") {
      const extra = trade.items.find((it) => !chosen.includes(it))!;
      invoiceLines.push(lineOf(extra, extra.qty[0]));
      comparison.push("NEW_IN_INVOICE");
    }
    if (variant === "estimate-removed-item") {
      invoiceLines = invoiceLines.filter((_, j) => j !== k);
      comparison[k] = "NOT_INVOICED";
    }
    if (variant === "duplicate-line") invoiceLines.push({ ...invoiceLines[k] });

    const expectedRules: string[] = [];
    if (variant === "line-total-error") {
      invoiceLines[k] = { ...invoiceLines[k], totalRappen: invoiceLines[k].totalRappen! + int(10, 50) * 100 };
      expectedRules.push("LINE_TOTAL_MISMATCH");
    }
    if (variant === "duplicate-line") expectedRules.push("DUPLICATE_LINE");

    const sum = invoiceLines.reduce((s, l) => s + l.totalRappen!, 0);
    let net = sum;
    if (variant === "net-sum-error") {
      net = sum + int(5, 40) * 100;
      expectedRules.push("NET_SUM_MISMATCH");
    }
    const rate = variant === "vat-rate-old" ? 770 : 810;
    if (variant === "vat-rate-old") expectedRules.push("VAT_RATE_PREVIOUS_PERIOD");
    let vatAmount = percentOfRappen(net, rate);
    if (variant === "vat-amount-error") {
      vatAmount += int(3, 20) * 100;
      expectedRules.push("VAT_AMOUNT_MISMATCH");
    }
    let gross = net + vatAmount;
    if (variant === "gross-error") {
      gross += int(2, 30) * 100;
      expectedRules.push("GROSS_TOTAL_MISMATCH");
    }
    if (variant === "cash-rounding" && roundTo5Rappen(gross) !== gross) {
      gross = roundTo5Rappen(gross);
      expectedRules.push("ROUNDING_5_RAPPEN");
    }
    let printedUid = issuer.uid;
    if (variant === "uid-invalid") {
      const last = Number(printedUid.slice(-1));
      printedUid = `${printedUid.slice(0, -1)}${(last + 1) % 10}`;
      // A UID has exactly one valid check digit; any other digit makes it invalid.
      expectedRules.push("UID_INVALID");
    }
    let qrAmount = gross;
    if (variant === "qr-amount-mismatch") {
      qrAmount = gross + int(5, 50) * 100;
      expectedRules.push("QR_AMOUNT_MISMATCH");
    }
    const qrAccount = variant === "qr-iban-mismatch" ? qrIban() : issuer.iban;
    if (variant === "qr-iban-mismatch") expectedRules.push("QR_IBAN_MISMATCH");

    const money = (r: number) => formatRappen(r);
    const render = (kind: "INVOICE" | "QUOTE", lines: InvoiceLine[], docNet: number, docVat: number, docGross: number, date: string, docNumber: string) => [
      `${issuer.name}, ${issuer.plz} ${issuer.town}`,
      `${t.uid} ${printedUid} ${t.vat}`,
      `${kind === "INVOICE" ? t.invoice : t.quote} ${t.no} ${docNumber} ${t.of} ${swissDate(date)}`,
      ...lines.map((l) => `${l.description} ${l.quantity} ${l.unit} ${t.at} ${money(l.unitPriceRappen!)} ${money(l.totalRappen!)}`),
      `${t.net} ${money(docNet)}`,
      `${t.vat} ${(rate / 100).toFixed(1)}% ${money(docVat)}`,
      `${t.total} ${money(docGross)}`,
      ...(kind === "INVOICE" ? [`${t.iban} ${issuer.iban.replace(/(.{4})/g, "$1 ").trim()}`] : []),
    ];
    const reference = qrReference();
    const payload = [
      "SPC", "0200", "1", qrAccount, "S", issuer.name, "", "", issuer.plz, issuer.town, "CH",
      "", "", "", "", "", "", "",
      (qrAmount / 100).toFixed(2), "CHF",
      "", "", "", "", "", "", "",
      "QRR", reference, "", "EPD",
      `//S1/10/${number}/11/${invoiceDate.slice(2).replace(/-/g, "")}/30/${printedUid.replace(/\D/g, "")}/32/${(rate / 100).toFixed(1)}:${(net / 100).toFixed(2)}`,
    ].join("\r\n");

    const invoice: InvoiceDocument = {
      kind: "INVOICE",
      issuer: { ...issuer, uid: printedUid },
      number,
      date: invoiceDate,
      currency: "CHF",
      lines: invoiceLines,
      netRappen: net,
      vat: [{ rateBp: rate, amountRappen: vatAmount }],
      grossRappen: gross,
      qrPayload: payload,
      text: render("INVOICE", invoiceLines, net, vatAmount, gross, invoiceDate, number),
    };
    let quote: InvoiceDocument | null = null;
    if (isEstimate) {
      const qNet = quoteLines.reduce((s, l) => s + l.totalRappen!, 0);
      const qVat = percentOfRappen(qNet, 810);
      const qNumber = `${quoteDate.slice(0, 4)}-${int(100, 999)}`;
      quote = {
        kind: "QUOTE",
        issuer: { ...issuer, uid: printedUid },
        number: qNumber,
        date: quoteDate,
        currency: "CHF",
        lines: quoteLines,
        netRappen: qNet,
        vat: [{ rateBp: 810, amountRappen: qVat }],
        grossRappen: qNet + qVat,
        qrPayload: null,
        text: render("QUOTE", quoteLines, qNet, qVat, qNet + qVat, quoteDate, qNumber),
      };
    }
    const otherInvoices: InvoiceCase["otherInvoices"] = [
      // Same issuer, another invoice: must not count as a duplicate.
      { claimNumber: `CL-2026-${digits(6)}`, identity: { issuerUid: issuer.uid, iban: issuer.iban, invoiceNumber: `${invoiceDate.slice(0, 4)}-${Number(number.slice(5)) === 999 ? 100 : Number(number.slice(5)) + 1}`, paymentReference: qrReference(), grossRappen: gross + 1000, documentDate: quoteDate } },
    ];
    if (variant === "duplicate-invoice") {
      otherInvoices.push({ claimNumber: `CL-2026-${digits(6)}`, identity: { issuerUid: issuer.uid, invoiceNumber: number.replace("-", " "), grossRappen: gross, documentDate: invoiceDate } });
    }

    cases.push({
      id: `INV-${String(i + 1).padStart(3, "0")}`,
      lang,
      trade: trade.key,
      variant,
      quote,
      invoice,
      otherInvoices,
      expected: {
        invoiceRules: expectedRules.sort(),
        comparison: quote ? [...comparison].sort() : null,
        duplicate: variant === "duplicate-invoice" ? "STRONG" : null,
      },
    });
  }
  return cases;
}
