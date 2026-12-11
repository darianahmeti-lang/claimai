import { generateInvoiceCases, type InvoiceCase, type InvoiceDocument } from "@/ai/benchmark/invoice-cases";

/**
 * Harder layouts of the same synthetic invoices: the printed values (the
 * truth) are those of generateInvoiceCases, only the way they are set
 * changes — as real invoices from different software do. No expected result
 * is changed; the variants only make reading harder.
 *
 * - table:      column layout with a header row, amounts without "CHF"
 * - multiline:  description on one line, quantity, price and total on the next
 * - noise:      letterhead, customer and order numbers, phone, payment terms,
 *               bank details and a payment-part text repeating amount and IBAN
 * - swiss-typo: "Fr." and the typographic apostrophe (1’234.50) plus noise
 * - scan:       the printed text as a photo (no text layer), for vision
 */
export const HARD_LAYOUTS = ["table", "multiline", "noise", "swiss-typo"] as const;
export type HardLayout = (typeof HARD_LAYOUTS)[number] | "scan";

export interface HardInvoiceCase extends InvoiceCase {
  layout: HardLayout;
  baseId: string;
}

const POSITION = /^(.*) (\d+(?:\.\d+)?) (\S+) (à|a) CHF ([\d'.]+) CHF ([\d'.]+)$/;
const HEADER: Record<InvoiceCase["lang"], string> = {
  de: "Pos.  Bezeichnung                               Menge  Einh.      Preis     Betrag",
  fr: "Pos.  Désignation                               Qté    Unité       Prix    Montant",
  it: "Pos.  Descrizione                               Qtà    Unità     Prezzo    Importo",
};
const NOISE: Record<InvoiceCase["lang"], { top: string[]; bottom: (gross: string, iban: string) => string[] }> = {
  de: {
    top: ["Tel. 052 123 45 67 · info@beispiel.invalid", "Kunden-Nr. 40221 · Auftrag 2026-55 · Objekt: Bahnhofstrasse 12, 8400 Winterthur"],
    bottom: (g, i) => ["Zahlbar innert 30 Tagen netto.", "Bankverbindung: Beispielbank AG, 8001 Zürich", "Zahlteil", `Konto / Zahlbar an ${i}`, `Betrag ${g}`],
  },
  fr: {
    top: ["Tél. 021 123 45 67 · info@exemple.invalid", "N° client 40221 · Commande 2026-55 · Objet: Rue du Lac 12, 1003 Lausanne"],
    bottom: (g, i) => ["Payable à 30 jours net.", "Banque: Banque Exemple SA, 1003 Lausanne", "Section paiement", `Compte / Payable à ${i}`, `Montant ${g}`],
  },
  it: {
    top: ["Tel. 091 123 45 67 · info@esempio.invalid", "N. cliente 40221 · Ordine 2026-55 · Oggetto: Via Lucino 12, 6900 Lugano"],
    bottom: (g, i) => ["Pagabile entro 30 giorni netto.", "Banca: Banca Esempio SA, 6900 Lugano", "Sezione pagamento", `Conto / Pagabile a ${i}`, `Importo ${g}`],
  },
};

function relayout(doc: InvoiceDocument, lang: InvoiceCase["lang"], layout: Exclude<HardLayout, "scan">): string[] {
  const out: string[] = [];
  let pos = 0;
  const gross = doc.text.find((l) => /CHF [\d'.]+\s*$/.test(l) && /total|totale/i.test(l))?.match(/CHF [\d'.]+/)?.[0] ?? "";
  const iban = doc.text.find((l) => l.startsWith("IBAN "))?.slice(5) ?? "";
  for (const line of doc.text) {
    const m = POSITION.exec(line);
    if (!m) {
      out.push(line);
      if (layout === "table" && /^(Rechnung|Offerte|Facture|Devis|Fattura|Preventivo)\b/.test(line)) out.push(HEADER[lang]);
      continue;
    }
    const [, desc, qty, unit, at, price, total] = m;
    pos++;
    if (layout === "table") out.push(`${String(pos).padEnd(5)} ${desc.padEnd(40)} ${qty.padStart(6)}  ${unit.padEnd(6)} ${price.padStart(9)} ${total.padStart(10)}`);
    else if (layout === "multiline") out.push(`${pos}. ${desc}`, `    ${qty} ${unit} ${at} CHF ${price}    CHF ${total}`);
    else out.push(line);
  }
  if (layout === "noise" || layout === "swiss-typo") {
    out.splice(1, 0, ...NOISE[lang].top);
    if (doc.kind === "INVOICE") out.push(...NOISE[lang].bottom(gross, iban));
  }
  return layout === "swiss-typo" ? out.map((l) => l.replace(/CHF (?=[\d'])/g, "Fr. ").replace(/(\d)'(\d{3})/g, "$1’$2")) : out;
}

/** One hard variant per base case (layouts in turn), plus `scans` base cases as photos. */
export function generateHardInvoiceCases(opts: { count?: number; scans?: number } = {}): HardInvoiceCase[] {
  const base = generateInvoiceCases(36).slice(0, opts.count ?? 18);
  const cases: HardInvoiceCase[] = base.map((c, i) => {
    const layout = HARD_LAYOUTS[i % HARD_LAYOUTS.length];
    const re = (d: InvoiceDocument | null) => (d ? { ...d, text: relayout(d, c.lang, layout) } : null);
    return { ...c, id: `${c.id}-${layout}`, baseId: c.id, layout, quote: re(c.quote), invoice: re(c.invoice)! };
  });
  // Scans: the original text, read from an image only (the image is rendered by the runner).
  for (const c of base.filter((x) => !x.quote).slice(0, opts.scans ?? 6)) cases.push({ ...c, id: `${c.id}-scan`, baseId: c.id, layout: "scan" });
  return cases;
}
