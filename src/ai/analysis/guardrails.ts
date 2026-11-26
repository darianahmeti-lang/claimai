import type { GuardrailEvent } from "@/ai/analysis/schema";

/**
 * Output guardrails, applied to whatever the model wrote before it is
 * stored or shown. The prompt already forbids these things; this is the
 * part that does not depend on the model listening.
 *
 * - Statements about coverage, liability, approval, rejection or payment
 *   are removed sentence by sentence from the summary, the rationale, the
 *   findings and the draft reply. ClaimAI's AI never decides a claim, and a
 *   sentence like "Der Schaden ist gedeckt" in a draft that a busy handler
 *   sends unchanged would be exactly that.
 * - Bank details, links, e-mail addresses and phone numbers are removed
 *   from the draft reply: a document can carry an attacker's IBAN or a
 *   phishing link, and the draft goes to the claimant under the insurer's
 *   name.
 *
 * Every removal is recorded as a GuardrailEvent with the removed text, so
 * the reviewer sees what was taken out and why.
 */

/** `\b` that also treats umlauts and accents as letters (JS `\b` is ASCII-only). */
const UNICODE_BOUNDARY = String.raw`(?:(?<![\p{L}\p{N}])(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])(?![\p{L}\p{N}]))`;
const unicodeWords = (re: RegExp) => new RegExp(re.source.replaceAll(String.raw`\b`, UNICODE_BOUNDARY), "iu");

const DECISION_PATTERNS: RegExp[] = [
  // German
  /\b(ist|sind|wäre|wären|wird|werden|scheint|scheinen|gilt|gelten)\b[^.!?\n]{0,50}\b(nicht\s+)?(gedeckt|versichert|deckungspflichtig|leistungspflichtig|ersatzpflichtig)\b/i,
  /\b(deckung|versicherungsschutz|leistungspflicht|haftung)\b[^.!?\n]{0,40}\b(besteht|bestehen|gegeben|liegt\s+vor|vorhanden|ausgeschlossen|entfällt|abgelehnt|bestätigt)\b/i,
  /\b(schaden|fall|schadenfall|antrag|forderung|anspruch|leistung)\b[^.!?\n]{0,50}\b(wird|werden|wurde|wurden|ist|sind)\b[^.!?\n]{0,30}\b(genehmigt|abgelehnt|bewilligt|anerkannt|zurückgewiesen|übernommen|bezahlt|erstattet|vergütet)\b/i,
  /\b(wir|die\s+versicherung|der\s+versicherer)\s+(werden\s+|wird\s+)?(den\s+schaden\s+|die\s+kosten\s+|den\s+betrag\s+)?(übernehmen|übernimmt|bezahlen|bezahlt|erstatten|erstattet|vergüten|vergütet|überweisen|überweist|genehmigen|lehnen)\b/i,
  /\b(wir|die\s+versicherung|der\s+versicherer)\s+(werden|wird)\b[^.!?\n]{0,60}\b(übernehmen|bezahlen|erstatten|vergüten|überweisen|auszahlen|zahlen)\b/i,
  /\b(auszahlung|zahlung|überweisung|vergütung|entschädigung)\b[^.!?\n]{0,50}\b(erfolgt|erfolgen|veranlasst|angewiesen|freigegeben|zugesichert|innert|innerhalb)\b/i,
  /\b(genehmigung|ablehnung)\s+(des|der)\s+(schadens|falls|forderung|leistung)\b/i,
  // French
  /\b(est|sont|sera|seront|serait)\s+(pas\s+|bien\s+)?(couvert|couverte|couverts|pris\s+en\s+charge|remboursé|remboursée|accepté|acceptée|refusé|refusée)(?![\p{L}])/iu,
  /\bnous\s+(allons\s+)?(prendre\s+en\s+charge|prenons\s+en\s+charge|rembourserons|remboursons|payerons|verserons)\b/i,
  // Italian
  /(?<![\p{L}])(è|sono|sarà|saranno)\s+(non\s+)?(coperto|coperta|coperti|rimborsato|rimborsata|accettato|accettata|respinto|respinta)(?![\p{L}])/iu,
  /\b(rimborseremo|pagheremo|verseremo)\b/i,
  // English
  /\b(is|are|will\s+be|would\s+be)\s+(not\s+)?(covered|approved|rejected|denied|reimbursed|paid\s+out)\b/i,
  /\bwe\s+will\s+(pay|reimburse|cover|approve|reject)\b/i,
].map(unicodeWords);

const CONTACT_PATTERNS: [string, RegExp][] = [
  ["IBAN", /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g],
  ["URL", /\b(?:https?:\/\/|www\.)[^\s<>"')]+/gi],
  ["E-Mail", /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi],
  ["Telefon", /(?:\+|00)\d{2}[\s./-]?(?:\(0\)[\s./-]?)?\d{2}[\s./-]?\d{3}[\s./-]?\d{2}[\s./-]?\d{2}\b|\b0\d{2}[\s./-]?\d{3}[\s./-]?\d{2}[\s./-]?\d{2}\b/g],
];

const shorten = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Splits into sentences, keeping line structure (the draft is a letter). */
function sentences(text: string): string[] {
  return text.match(/[^.!?\n]+[.!?]*[ \t]*|\n/g) ?? [];
}

export function containsDecisionStatement(text: string): boolean {
  return DECISION_PATTERNS.some((p) => p.test(text));
}

export function removeDecisionStatements(
  text: string,
  field: GuardrailEvent["field"],
  events: GuardrailEvent[],
): string {
  if (!containsDecisionStatement(text)) return text;
  const kept: string[] = [];
  for (const s of sentences(text)) {
    if (s !== "\n" && containsDecisionStatement(s)) {
      events.push({ field, rule: "DECISION_OR_COVERAGE_STATEMENT", excerpt: shorten(s.trim()) });
      continue;
    }
    kept.push(s);
  }
  return kept.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function removeContactData(text: string, events: GuardrailEvent[]): string {
  let out = text;
  for (const [label, re] of CONTACT_PATTERNS) {
    out = out.replace(re, (m) => {
      events.push({ field: "draftResponse", rule: "UNTRUSTED_CONTACT_DATA", excerpt: `${label}: ${shorten(m, 60)}` });
      return "[entfernt]";
    });
  }
  return out;
}
