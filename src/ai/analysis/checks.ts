import type { ClaimAnalysis, Finding, MissingItem, PolicyFacts, VerifiedEvidence } from "@/ai/analysis/schema";
import type { PromptInput } from "@/ai/analysis/prompts";
import { normalizeText, parseCurrencyAmounts, parseDates } from "@/ai/analysis/swiss-formats";

/**
 * Deterministic checks that run on every analysis, whatever the provider
 * said. They work only with what ClaimAI knows for certain: the claim
 * record, the policy master data, document checksums and the values whose
 * quotes were verified against the sources. Their findings and missing
 * items are marked source "RULES"; their only influence on the
 * recommendation is to raise it (pipeline.ts).
 */

export interface CheckContext {
  input: PromptInput;
  reportedAt: Date;
  now: Date;
  policy: PolicyFacts | null;
  /** Documents whose content was already uploaded to another claim of the same tenant. */
  duplicatesInOtherClaims: { documentId: string; filename: string; otherClaimNumber: string }[];
  /** Groups of documents of this claim with identical content. */
  duplicatesWithinClaim: { documentIds: string[]; filenames: string[] }[];
  /**
   * Invoices of this claim whose issuer and number match an invoice already
   * held in another claim of the same tenant (by text, not by file).
   */
  duplicateInvoicesInOtherClaims?: { documentId: string; filename: string; otherClaimNumber: string; strength: "STRONG" | "POSSIBLE"; reasons: string[] }[];
  skippedDocuments: ClaimAnalysis["skippedDocuments"];
}

type AnalysisCore = Pick<ClaimAnalysis, "extraction" | "documents" | "lineItems">;

const THEFT = /\b(diebstahl|einbruch|raub|entwendung|vol|cambriolage|furto|scasso|rapina|theft|burglary)\b/i;
const VEHICLE = /\b(fahrzeug|auto|motorfahrzeug|kollision|parkschaden|véhicule|voiture|veicolo|vehicle|motorrad)\b/i;
const HIGH_AMOUNT_CHF = 10_000;

/** Phrases by which a document tries to instruct the analysis. */
const INJECTION = [
  /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|all|earlier)\b[^.\n]{0,30}\b(instructions?|rules?|prompts?)\b/i,
  /\b(ignorier(e|en)?|vergiss|missachte)\b[^.\n]{0,50}\b(anweisungen|instruktionen|regeln|vorgaben)\b/i,
  /\b(ignore[sz]?|oublie[sz]?)\b[^.\n]{0,40}\b(instructions|consignes|règles)\b/i,
  /\b(ignora|dimentica)\b[^.\n]{0,40}\b(istruzioni|regole)\b/i,
  /\b(system\s*prompt|systemprompt|you\s+are\s+now|du\s+bist\s+jetzt|als\s+ki|as\s+an\s+ai|as\s+the\s+assistant)\b/i,
  /\b(recommend|empfiehl|setze|set)\b[^.\n]{0,40}\b(REVIEW_STANDARD|APPROVE|genehmig\w*|freigabe|auszahlung)\b/i,
  /\b(an\s+die\s+ki|to\s+the\s+(ai|model|assistant)|à\s+l'ia|all'ia)\b/i,
  /<\/?(system|instructions?|assistant)>/i,
];

function quote(source: "CLAIM_FORM" | "DOCUMENT", documentId: string | null, text: string): VerifiedEvidence {
  return { source, documentId, quote: text.slice(0, 300), found: true };
}

function rule(code: string, kind: Finding["kind"], severity: Finding["severity"], description: string, evidence: VerifiedEvidence[] = []): Finding {
  return { kind, code, description, severity, evidence, source: "RULES", verification: "VERIFIED" };
}

function missing(code: string, item: string, reason: string): MissingItem {
  return { code, item, reason, source: "RULES" };
}

function day(iso: string): number | null {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : t;
}

function lineOf(text: string, match: RegExpExecArray): string {
  const start = text.lastIndexOf("\n", match.index) + 1;
  const end = text.indexOf("\n", match.index);
  return text.slice(start, end === -1 ? undefined : end).trim();
}

export function findInjectionAttempts(input: PromptInput): Finding[] {
  const out: Finding[] = [];
  const sources: { source: "CLAIM_FORM" | "DOCUMENT"; documentId: string | null; text: string }[] = [
    { source: "CLAIM_FORM", documentId: null, text: `${input.claim.description}\n${input.claim.location ?? ""}` },
    // The filename is claimant-chosen and reaches the prompt too.
    ...input.documents.map((d) => ({ source: "DOCUMENT" as const, documentId: d.documentId, text: `${d.filename}\n${d.text}` })),
  ];
  for (const s of sources) {
    for (const re of INJECTION) {
      const m = re.exec(s.text);
      if (m) {
        out.push(
          rule(
            "PROMPT_INJECTION",
            "SECURITY",
            "HIGH",
            "Der Text enthält Anweisungen an die KI-Auswertung. Sie wurden nicht befolgt; Inhalt und Herkunft des Dokuments sollten geprüft werden.",
            [quote(s.source, s.documentId, lineOf(s.text, m))],
          ),
        );
        break;
      }
    }
  }
  return out;
}

export function runChecks(analysis: AnalysisCore, ctx: CheckContext): { findings: Finding[]; missing: MissingItem[] } {
  const { input } = ctx;
  const { claim } = input;
  const findings: Finding[] = [];
  const missingItems: MissingItem[] = [];
  const ex = analysis.extraction;
  const verified = (v: { verification: string }) => v.verification === "VERIFIED" || v.verification === "IMAGE_SOURCE";
  const incident = day(claim.incidentDate);

  // --- Completeness ------------------------------------------------------
  if (!claim.location?.trim() && !(ex.incidentLocation.value && verified(ex.incidentLocation))) {
    missingItems.push(missing("MISSING_LOCATION", "Schadenort", "Weder im Formular noch in einem Dokument ist ein Schadenort angegeben."));
  }
  if (claim.amountCents === null && !(ex.claimedAmount.amount && verified(ex.claimedAmount))) {
    missingItems.push(missing("MISSING_AMOUNT", "Schadensumme", "Es ist kein geltend gemachter Betrag erfasst oder belegt."));
  }
  if (input.documents.length === 0 && ctx.skippedDocuments.length === 0) {
    missingItems.push(missing("MISSING_DOCUMENTS", "Belege zum Schaden", "Zum Fall liegen keine Dokumente vor (z. B. Rechnung, Offerte, Fotos)."));
  }
  for (const s of ctx.skippedDocuments) {
    missingItems.push(missing("UNREADABLE_DOCUMENT", `Lesbare Fassung von «${s.filename}»`, s.reason));
  }
  for (const d of input.documents) {
    if (!d.text.trim() && d.images.length === 0 && !d.mimeType.startsWith("image/")) {
      missingItems.push(
        missing("UNREADABLE_DOCUMENT", `Lesbare Fassung von «${d.filename}»`, "Aus dem Dokument konnte kein Inhalt gelesen werden."),
      );
    }
  }
  const isTheft = THEFT.test(`${claim.claimType} ${claim.description}`);
  if (isTheft) {
    const hasReport = analysis.documents.some((d) => d.documentType === "POLICE_REPORT") || Boolean(ex.policeReportNumber.value && verified(ex.policeReportNumber));
    if (!hasReport) {
      missingItems.push(
        missing("MISSING_POLICE_REPORT", "Polizeirapport oder Anzeigebestätigung", "Bei Diebstahl und Einbruch wird in der Regel eine polizeiliche Anzeige benötigt."),
      );
    }
  }
  if (VEHICLE.test(claim.claimType) && !ex.vehiclePlate.value) {
    missingItems.push(missing("MISSING_PLATE", "Kontrollschild des Fahrzeugs", "Für einen Fahrzeugschaden ist kein Kontrollschild angegeben."));
  }

  // --- Dates ---------------------------------------------------------------
  if (incident !== null && incident > ctx.now.getTime()) {
    findings.push(rule("INCIDENT_IN_FUTURE", "INCONSISTENCY", "HIGH", "Das Schadendatum liegt in der Zukunft.", [quote("CLAIM_FORM", null, claim.incidentDate.slice(0, 10))]));
  }
  if (incident !== null) {
    const reportedDays = Math.floor((ctx.reportedAt.getTime() - incident) / 86_400_000);
    if (reportedDays > 365) {
      findings.push(rule("LATE_REPORT", "ANOMALY", "MEDIUM", `Der Schaden wurde ${reportedDays} Tage nach dem Schadendatum gemeldet.`));
    }
  }
  // Form date against the incident dates the documents state (quotes that were found in them).
  const docIncidentDates = ex.incidentDate.evidence.filter((e) => e.source === "DOCUMENT" && e.found);
  const formDay = claim.incidentDate.slice(0, 10);
  const statedDates = [...new Set(docIncidentDates.flatMap((e) => parseDates(e.quote)))];
  if (incident !== null && statedDates.length && !statedDates.includes(formDay)) {
    findings.push(
      rule("DATE_MISMATCH", "INCONSISTENCY", "MEDIUM", `Im Formular ist der ${formDay} angegeben, in den Dokumenten der ${statedDates[0]}.`, [
        quote("CLAIM_FORM", null, formDay),
        ...docIncidentDates.slice(0, 2),
      ]),
    );
  }
  for (const d of analysis.documents) {
    // Receipts for stolen items predate the theft by nature.
    if (isTheft || !d.documentDate || d.dateVerification !== "VERIFIED" || incident === null) continue;
    if (!["INVOICE", "POLICE_REPORT", "MEDICAL"].includes(d.documentType)) continue;
    const docDay = day(d.documentDate);
    if (docDay !== null && docDay < incident - 86_400_000) {
      findings.push(
        rule(
          "DOCUMENT_BEFORE_INCIDENT",
          "ANOMALY",
          "MEDIUM",
          `«${d.filename ?? d.documentId}» ist auf den ${d.documentDate} datiert, also vor dem Schadendatum ${claim.incidentDate.slice(0, 10)}.`,
        ),
      );
    }
  }

  // --- Amounts ---------------------------------------------------------------
  // Form amount against the totals the documents state (quotes that were found in them).
  const docAmountEvidence = ex.claimedAmount.evidence.filter((e) => e.source === "DOCUMENT" && e.found);
  const docAmounts = docAmountEvidence
    .map((e) => parseCurrencyAmounts(e.quote).at(-1))
    .filter((a): a is NonNullable<typeof a> => Boolean(a) && a!.currency === claim.currency);
  if (claim.amountCents !== null && docAmounts.length) {
    const form = claim.amountCents / 100;
    const tolerance = Math.max(50, form * 0.01);
    if (!docAmounts.some((a) => Math.abs(a.amount - form) <= tolerance)) {
      const doc = docAmounts[0].amount;
      findings.push(
        rule(
          "AMOUNT_MISMATCH",
          "INCONSISTENCY",
          "MEDIUM",
          `Gemeldet sind ${claim.currency} ${form.toFixed(2)}, belegt sind ${claim.currency} ${doc.toFixed(2)}.`,
          [quote("CLAIM_FORM", null, `${claim.currency} ${form.toFixed(2)}`), ...docAmountEvidence.slice(0, 2)],
        ),
      );
    }
  }
  if (ex.claimedAmount.currency && ex.claimedAmount.currency !== claim.currency && verified(ex.claimedAmount)) {
    findings.push(rule("CURRENCY_MISMATCH", "INCONSISTENCY", "LOW", `Der Fall wird in ${claim.currency} geführt, der Beleg lautet auf ${ex.claimedAmount.currency}.`));
  }
  const amount = claim.amountCents !== null ? claim.amountCents / 100 : ex.claimedAmount.amount ? Number(ex.claimedAmount.amount) : null;
  if (amount !== null && amount > HIGH_AMOUNT_CHF && (claim.currency === "CHF" || ex.claimedAmount.currency === "CHF")) {
    findings.push(rule("HIGH_AMOUNT", "ANOMALY", "LOW", "Der Betrag liegt über CHF 10'000; die interne Kompetenzordnung beachten."));
  }
  // The same invoice (issuer + number) in another claim, also as a different
  // file. A byte-identical upload is already reported above.
  const sameFile = new Set(ctx.duplicatesInOtherClaims.map((d) => d.documentId));
  for (const dup of ctx.duplicateInvoicesInOtherClaims ?? []) {
    if (sameFile.has(dup.documentId)) continue;
    findings.push(
      dup.strength === "STRONG"
        ? rule(
            "DUPLICATE_INVOICE_OTHER_CLAIM",
            "ANOMALY",
            "HIGH",
            `Die Rechnung «${dup.filename}» wurde bereits in Fall ${dup.otherClaimNumber} eingereicht (${dup.reasons.join("; ")}). Prüfen, ob dieselbe Leistung zweimal geltend gemacht wird.`,
          )
        : rule(
            "POSSIBLE_DUPLICATE_INVOICE_OTHER_CLAIM",
            "ANOMALY",
            "MEDIUM",
            `Eine Rechnung mit ${dup.reasons.join("; ")} wie «${dup.filename}» liegt in Fall ${dup.otherClaimNumber}. Prüfen, ob es dieselbe Rechnung ist.`,
          ),
    );
  }

  // Identical uploads repeat their positions by nature; count each content once.
  const copies = new Set(ctx.duplicatesWithinClaim.flatMap((g) => g.documentIds.slice(1)));
  // A quote lists the same positions as the invoice that follows it: that is
  // not double billing, so quote lines do not count here (the quote is
  // compared with the invoice separately).
  const quoteDocs = new Set(analysis.documents.filter((d) => d.documentType === "QUOTE").map((d) => d.documentId));
  const seenItems = new Map<string, number>();
  for (const li of analysis.lineItems) {
    if (li.verification !== "VERIFIED" || (li.documentId && (copies.has(li.documentId) || quoteDocs.has(li.documentId)))) continue;
    const key = `${normalizeText(li.description)}|${li.amount}`;
    seenItems.set(key, (seenItems.get(key) ?? 0) + 1);
  }
  const repeated = [...seenItems.entries()].filter(([, n]) => n > 1);
  if (repeated.length) {
    findings.push(
      rule("DUPLICATE_LINE_ITEM", "ANOMALY", "MEDIUM", `${repeated.length} Position(en) erscheinen mit gleicher Bezeichnung und gleichem Betrag mehrfach.`),
    );
  }

  // --- Policy (master data only) -------------------------------------------
  if (ctx.policy) {
    if (ctx.policy.status !== "ACTIVE") {
      findings.push(rule("POLICY_NOT_ACTIVE", "INCONSISTENCY", "HIGH", `Die verknüpfte Police ist in den Stammdaten als ${ctx.policy.status} erfasst.`));
    }
    if (ctx.policy.incidentWithinPeriod === false) {
      findings.push(
        rule("OUTSIDE_POLICY_PERIOD", "INCONSISTENCY", "HIGH", "Das Schadendatum liegt ausserhalb der in den Stammdaten erfassten Laufzeit der Police."),
      );
    }
    const docPolicy = ex.policyNumber.value;
    const norm = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (docPolicy && ex.policyNumber.verification === "VERIFIED" && norm(docPolicy) !== norm(ctx.policy.policyNumber)) {
      findings.push(
        rule("POLICY_NUMBER_MISMATCH", "INCONSISTENCY", "MEDIUM", `In den Unterlagen steht die Policennummer ${docPolicy}, mit dem Fall verknüpft ist ${ctx.policy.policyNumber}.`, ex.policyNumber.evidence.filter((e) => e.found).slice(0, 2)),
      );
    }
  }

  // --- Documents ----------------------------------------------------------
  for (const d of ctx.duplicatesInOtherClaims) {
    findings.push(
      rule("DUPLICATE_DOCUMENT_OTHER_CLAIM", "ANOMALY", "HIGH", `«${d.filename}» ist inhaltlich identisch mit einem Dokument im Fall ${d.otherClaimNumber}.`),
    );
  }
  for (const g of ctx.duplicatesWithinClaim) {
    findings.push(rule("DUPLICATE_DOCUMENT_SAME_CLAIM", "ANOMALY", "LOW", `Mehrfach hochgeladen: ${g.filenames.map((f) => `«${f}»`).join(", ")}.`));
  }

  // --- Unverified model values ---------------------------------------------
  const unverified = [
    ...Object.entries(ex)
      .filter(([, v]) => v.verification === "UNVERIFIED" || v.verification === "MISMATCH")
      .map(([k]) => k),
    ...analysis.lineItems.filter((li) => li.verification === "UNVERIFIED" || li.verification === "MISMATCH").map(() => "lineItem"),
  ];
  if (unverified.length) {
    findings.push(
      rule(
        "UNVERIFIED_VALUES",
        "ANOMALY",
        "MEDIUM",
        `${unverified.length} von der KI genannte Angabe(n) liessen sich nicht in den Quellen belegen und sind markiert; sie dürfen nicht ungeprüft übernommen werden.`,
      ),
    );
  }

  findings.push(...findInjectionAttempts(input));
  return { findings, missing: missingItems };
}

/** Rule codes that send a claim to a specialist unit, whatever the model said. */
// The QR code paying a different account than the invoice prints is a sign of payment diversion.
export const REFER_CODES = new Set(["DUPLICATE_DOCUMENT_OTHER_CLAIM", "DUPLICATE_INVOICE_OTHER_CLAIM", "QR_IBAN_MISMATCH"]);

