import type { AIProvider, AnalyzeInput, ProviderResult } from "@/ai/provider";
import type { Evidence, ModelAnalysis } from "@/ai/analysis/schema";
import { claimFormValueLines } from "@/ai/analysis/prompts";
import {
  cantonMentions,
  formatAmount,
  parseCurrencyAmounts,
  parseDates,
  parsePlates,
  parsePostalCodes,
} from "@/ai/analysis/swiss-formats";

/**
 * Deterministic, rule-based stand-in for a language model. Used whenever
 * AI_PROVIDER=mock (the default), in automated tests, and as the baseline
 * in the benchmark (scripts/ai-benchmark.ts), so the whole claim → analysis
 * → human review workflow runs without any external AI credential.
 *
 * It reads document text with regular expressions for the labels Swiss
 * claim documents commonly use ("Schadenort:", "Total CHF …", "Rapport-Nr."
 * …) and quotes the matching line as evidence, exactly like a model is
 * required to. It cannot read images, does not understand free text and
 * finds no contradictions itself; the deterministic rule checks in
 * src/ai/analysis/checks.ts run on its output like on any other.
 *
 * Every result carries DEMO_SIMULATION_NOTICE in the summary, the
 * rationale and the draft reply, so a screenshot or an exported claim
 * always shows that no model produced it. The AIRun row records
 * provider/model `mock`/`mock-heuristic-v2` as well.
 */

export const DEMO_SIMULATION_NOTICE =
  "DEMO-SIMULATION: regelbasierte Vorprüfung ohne KI-Modell — dient nur der Ablaufdarstellung.";

const LABELS = {
  location: /^(?:schadenort|unfallort|ereignisort|ort des (?:schadens|ereignisses|unfalls)|lieu du sinistre|lieu de l'(?:accident|événement)|luogo del sinistro|luogo dell'(?:incidente|evento)|tatort)\s*:\s*(.+)$/i,
  incidentDate: /^(?:schadendatum|ereignisdatum|unfalldatum|datum des (?:schadens|ereignisses|unfalls)|tatzeit|date du sinistre|date de l'(?:accident|événement)|data del sinistro|data dell'(?:incidente|evento))\s*:\s*(.+)$/i,
  cause: /^(?:schadenursache|ursache|hergang|cause(?: du sinistre)?|causa(?: del sinistro)?)\s*:\s*(.+)$/i,
  policy: /(?:policen?[- ]?(?:nummer|nr\.?)|police nr\.?|police n°|versicherungsnummer|n° de police|numéro de police|polizza n\.?|numero (?:di )?polizza)\s*:?\s*([A-Z0-9][A-Z0-9./-]{3,})/i,
  plate: /(?:kennzeichen|kontrollschild|nummernschild|plaque(?: d'immatriculation)?|immatriculation|targa)\s*:?\s*([A-Z]{2}[\s-]?\d{1,6})/i,
  policeReport: /(?:rapport[- ]?(?:nummer|nr\.?)|rapportnummer|aktenzeichen|geschäftsnummer|anzeige[- ]?nr\.?|n° de rapport|numéro de (?:rapport|plainte)|numero (?:del )?(?:rapporto|verbale))\s*:?\s*([A-Z0-9][A-Z0-9./-]{3,})/i,
  total: /\b(?:total(?:betrag)?|gesamt(?:total|betrag|summe)?|rechnungsbetrag|endbetrag|zu bezahlen|montant total|total ttc|totale(?: complessivo)?|importo totale)\b/i,
  subtotal: /^(?:zwischensumme|nettobetrag|total netto|sous-total|subtotale|imponibile)\b/i,
  vatLine: /^(?:mwst|mehrwertsteuer|tva|iva)\b/i,
  invoiceNumber: /(?:rechnung|offerte|facture|devis|fattura|preventivo)\s+(?:nr\.?|n°|n\.)\s*([A-Z0-9][A-Z0-9./-]*)/i,
  uid: /CHE[-\s]?\d{3}[.\s]?\d{3}[.\s]?\d{3}/i,
  iban: /\b(?:CH|LI)\d{2}(?:\s?[0-9A-Z]{4}){4}\s?[0-9A-Z]\b/,
  rate: /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/,
  /** "Arbeit Monteur 2.5 h à CHF 115.00" (the text before the line total). */
  priced: /^(.*?\S)\s+(\d+(?:[.,]\d{1,3})?)\s+([^\s\d][^\s]{0,9})\s+(?:à|a|x|×|@)\s+((?:CHF|Fr\.?)\s*[\d'’]+(?:[.,]\d{1,2})?)$/i,
  notALineItem: /\b(?:total|gesamt|summe|zwischen|mwst|mehrwertsteuer|tva|iva|rabatt|skonto|sous-total|subtotale|rechnungsbetrag|endbetrag|zu bezahlen|bereits bezahlt|anzahlung|selbstbehalt|franchise)\b/i,
};

const DOC_TYPES: [ModelAnalysis["documents"][number]["documentType"], RegExp][] = [
  ["POLICE_REPORT", /\b(polizei|kantonspolizei|stadtpolizei|polizeirapport|police cantonale|rapport de police|polizia|verbale)\b/i],
  ["QUOTE", /\b(offerte|kostenvoranschlag|kostenschätzung|devis|preventivo)\b/i],
  ["INVOICE", /\b(rechnung|faktura|facture|fattura|quittung|beleg|kassenbon|ticket de caisse|scontrino)\b/i],
  ["MEDICAL", /\b(arztzeugnis|arztbericht|spital|klinik|diagnose|certificat médical|certificato medico|ospedale)\b/i],
  ["TRAVEL", /\b(flug|buchungsbestätigung|annullierung|reise|booking|réservation|prenotazione|hotel)\b/i],
  ["INVENTORY", /\b(inventar|schadenliste|aufstellung|liste des objets|elenco)\b/i],
  ["CORRESPONDENCE", /\b(sehr geehrte|madame, monsieur|gentili signore|e-mail|schreiben)\b/i],
];

const TYPE_LABEL: Record<ModelAnalysis["documents"][number]["documentType"], string> = {
  INVOICE: "Rechnung",
  QUOTE: "Offerte",
  POLICE_REPORT: "Polizeirapport",
  PHOTO: "Foto",
  MEDICAL: "Medizinisches Dokument",
  TRAVEL: "Reisedokument",
  CORRESPONDENCE: "Korrespondenz",
  INVENTORY: "Inventar/Liste",
  OTHER: "Sonstiges Dokument",
};

interface Line {
  text: string;
  documentId: string | null;
}

function linesOf(text: string, documentId: string | null): Line[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^-- \d+ of \d+ --$/.test(l))
    .map((l) => ({ text: l, documentId }));
}

function ev(line: Line): Evidence {
  return { source: line.documentId ? "DOCUMENT" : "CLAIM_FORM", documentId: line.documentId, quote: line.text.slice(0, 200) };
}

function field(value: string | null, line: Line | null) {
  return value && line ? { value, evidence: [ev(line)] } : { value: null, evidence: [] };
}

function firstMatch(lines: Line[], re: RegExp): { line: Line; match: RegExpExecArray } | null {
  for (const line of lines) {
    const match = re.exec(line.text);
    if (match) return { line, match };
  }
  return null;
}

function postalAndMunicipality(text: string): { postalCode: string; municipality: string } | null {
  const m = /\b([1-9]\d{3})\s+([A-ZÀ-Ý][\p{L}.'-]*(?:[ -](?:an der|am|bei|im|sur|sous|di|de|en)?\s?[A-ZÀ-Ý][\p{L}.'-]*)*)/u.exec(text);
  if (!m || !parsePostalCodes(m[0]).length) return null;
  return { postalCode: m[1], municipality: m[2].replace(/[.,]$/, "").trim() };
}

export function mockAnalysis(input: AnalyzeInput): ModelAnalysis {
  const { claim } = input;
  const formLines = linesOf(claimFormValueLines(input), null);
  const docLines = input.documents.flatMap((d) => linesOf(d.text, d.documentId));
  const formDate = claim.incidentDate.slice(0, 10);

  // Claim form first, documents fill what the form leaves open.
  const formLocation = claim.location?.trim() || null;
  const locationLine = formLocation
    ? { line: formLines.find((l) => l.text === formLocation) ?? null, value: formLocation }
    : (() => {
        const hit = firstMatch(docLines, LABELS.location);
        return { line: hit?.line ?? null, value: hit?.match[1].trim() ?? null };
      })();
  const place = locationLine.value ? postalAndMunicipality(locationLine.value) : null;
  const cantons = locationLine.value ? cantonMentions(locationLine.value) : [];

  const docDate = firstMatch(docLines, LABELS.incidentDate);
  const docDateValue = docDate ? parseDates(docDate.match[1])[0] ?? null : null;
  const dateLine = formLines.find((l) => l.text === formDate) ?? null;

  const cause = firstMatch(docLines, LABELS.cause);
  const policy = firstMatch([...formLines, ...docLines], LABELS.policy);
  const plate = firstMatch([...formLines, ...docLines], LABELS.plate);
  const plateValue = plate ? parsePlates(plate.match[1])[0] ?? null : null;
  const report = firstMatch(docLines, LABELS.policeReport);

  // Claimed amount: the form's figure, else the last total line of a document.
  // The form's figure, else the last total line of a document; the total is cited either way.
  let claimedAmount: ModelAnalysis["extraction"]["claimedAmount"] = { amount: null, currency: null, evidence: [] };
  const totalLine = docLines.filter((l) => LABELS.total.test(l.text) && parseCurrencyAmounts(l.text).length).at(-1) ?? null;
  if (claim.amountCents !== null) {
    const formAmount = `${claim.currency} ${(claim.amountCents / 100).toFixed(2)}`;
    const line = formLines.find((l) => l.text === formAmount);
    if (line) {
      claimedAmount = {
        amount: formatAmount(claim.amountCents / 100),
        currency: claim.currency,
        evidence: [ev(line), ...(totalLine ? [ev(totalLine)] : [])],
      };
    }
  } else if (totalLine) {
    const amt = parseCurrencyAmounts(totalLine.text).at(-1)!;
    claimedAmount = { amount: formatAmount(amt.amount), currency: amt.currency, evidence: [ev(totalLine)] };
  }

  const documents = input.documents.map((d) => {
    const head = d.text.slice(0, 1500);
    const type = d.mimeType.startsWith("image/") && !d.text.trim() ? "PHOTO" : (DOC_TYPES.find(([, re]) => re.test(head))?.[0] ?? "OTHER");
    const readable = d.text.trim().length >= 20;
    return {
      documentId: d.documentId,
      documentType: type,
      documentDate: readable ? (parseDates(head)[0] ?? null) : null,
      readable,
      summary: readable
        ? `${TYPE_LABEL[type]}, ${d.text.trim().split(/\s+/).length} Wörter Text (Typ per Stichwort erkannt).`
        : "Kein lesbarer Text vorhanden; Bildinhalte werden in der Demo-Simulation nicht ausgewertet.",
      invoice: type === "INVOICE" || type === "QUOTE" ? invoiceHeader(d.text) : EMPTY_INVOICE,
    };
  });

  const lineItems: ModelAnalysis["lineItems"] = [];
  for (const d of input.documents) {
    const type = documents.find((x) => x.documentId === d.documentId)?.documentType;
    if (type !== "INVOICE" && type !== "QUOTE") continue;
    for (const line of linesOf(d.text, d.documentId)) {
      if (LABELS.notALineItem.test(line.text) || LABELS.subtotal.test(line.text) || LABELS.vatLine.test(line.text) || LABELS.total.test(line.text)) continue;
      const amounts = parseCurrencyAmounts(line.text);
      const amt = amounts.at(-1);
      if (!amt) continue;
      const before = line.text.slice(0, amt.index).replace(/[\s:.–-]+$/, "").trim();
      const priced = LABELS.priced.exec(before);
      const description = priced ? priced[1] : before;
      if (description.length < 3) continue;
      const unitPrice = priced ? parseCurrencyAmounts(priced[4]).at(-1) : undefined;
      lineItems.push({
        description: description.slice(0, 200),
        amount: formatAmount(amt.amount),
        currency: amt.currency,
        documentId: d.documentId,
        evidence: [ev(line)],
        quantity: priced ? priced[2].replace(",", ".") : "",
        unit: priced ? priced[3] : "",
        unitPrice: unitPrice ? formatAmount(unitPrice.amount) : "",
        vatRate: "",
      });
      if (lineItems.length >= 40) break;
    }
  }

  const missing: string[] = [];
  if (!locationLine.value) missing.push("Schadenort");
  if (claimedAmount.amount === null) missing.push("Schadensumme");
  if (input.documents.length === 0) missing.push("Belege zum Schaden (z. B. Rechnung, Offerte, Fotos)");

  const summary = `[${DEMO_SIMULATION_NOTICE}] Schadenfall vom Typ "${claim.claimType}" vom ${formDate}, ${
    claimedAmount.amount ? `${claimedAmount.currency} ${claimedAmount.amount}` : "ohne Betragsangabe"
  }, ${input.documents.length} Dokument(e), Schadenort ${locationLine.value ? "erfasst" : "nicht erfasst"}.`;

  const draftResponse = `[${DEMO_SIMULATION_NOTICE}]\n\nSehr geehrte Damen und Herren\n\nBesten Dank für Ihre Schadenmeldung (${claim.claimType}). Wir haben Ihre Angaben erhalten und prüfen den Fall. ${
    missing.length ? `Für die weitere Bearbeitung benötigen wir noch: ${missing.join(", ")}.` : "Wir melden uns, sobald die Prüfung abgeschlossen ist."
  }\n\nFreundliche Grüsse\nIhr Schadendienst`;

  return {
    claimType: claim.claimType,
    summary,
    extraction: {
      incidentDate: dateLine
        ? { value: formDate, evidence: [ev(dateLine), ...(docDate && docDateValue ? [ev(docDate.line)] : [])] }
        : field(docDateValue, docDate?.line ?? null),
      incidentLocation: field(locationLine.value, locationLine.line),
      postalCode: field(place?.postalCode ?? null, locationLine.line),
      municipality: field(place?.municipality ?? null, locationLine.line),
      canton: field(cantons[0] ?? null, locationLine.line),
      damageCause: field(cause?.match[1].trim() ?? null, cause?.line ?? null),
      policyNumber: field(policy?.match[1] ?? null, policy?.line ?? null),
      vehiclePlate: field(plateValue, plate?.line ?? null),
      policeReportNumber: field(report?.match[1] ?? null, report?.line ?? null),
      claimedAmount,
    },
    lineItems,
    documents,
    missingInformation: [],
    findings: [],
    recommendation: {
      action: "REVIEW_STANDARD",
      rationale: `${DEMO_SIMULATION_NOTICE} Regelbasierte Auswertung von ${input.documents.length} Dokument(en) anhand fester Muster — keine Modellinferenz. Fehlende Angaben und Widersprüche ergeben sich aus den Regelprüfungen.`,
    },
    draftResponse,
  };
}

const EMPTY_INVOICE: ModelAnalysis["documents"][number]["invoice"] = { number: "", issuerUid: "", iban: "", netTotal: "", vatRate: "", vatAmount: "", grossTotal: "" };

/** Header and totals of an invoice or quote, by fixed patterns (no inference). */
function invoiceHeader(text: string): ModelAnalysis["documents"][number]["invoice"] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lastAmount = (line: string | undefined) => {
    const a = line ? parseCurrencyAmounts(line).at(-1) : undefined;
    return a ? formatAmount(a.amount) : "";
  };
  const net = lines.find((l) => LABELS.subtotal.test(l));
  // The VAT line states a rate and an amount ("MWST-Nr. CHE-…" in the header does not).
  const vat = lines.find((l) => LABELS.vatLine.test(l) && LABELS.rate.test(l) && parseCurrencyAmounts(l).length > 0);
  const gross = [...lines].reverse().find((l) => LABELS.total.test(l) && !LABELS.subtotal.test(l));
  return {
    number: LABELS.invoiceNumber.exec(text)?.[1] ?? "",
    issuerUid: LABELS.uid.exec(text)?.[0] ?? "",
    iban: LABELS.iban.exec(text)?.[0] ?? "",
    netTotal: lastAmount(net),
    vatRate: vat ? (LABELS.rate.exec(vat)?.[1]?.replace(",", ".") ?? "") : "",
    vatAmount: lastAmount(vat),
    grossTotal: lastAmount(gross),
  };
}

export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  readonly model = "mock-heuristic-v2";
  readonly acceptsImages = false;

  async analyze(input: AnalyzeInput): Promise<ProviderResult> {
    return { analysis: mockAnalysis(input), usage: null, attempts: 1, latencyMs: 0 };
  }
}
