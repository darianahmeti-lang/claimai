import type { AIProvider, AnalyzeClaimInput } from "@/ai/provider";
import type { ClaimAnalysisOutput } from "@/ai/schema";

/**
 * Deterministic mock AI provider. Used whenever AI_PROVIDER=mock (the
 * default) so the full claim → AI review → human decision workflow runs
 * end-to-end without any external AI credential (spec §101).
 */
export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  readonly model = "mock-heuristic-v1";

  async analyzeClaim(input: AnalyzeClaimInput): Promise<ClaimAnalysisOutput> {
    const { claim, documents } = input;
    const missingInformation: string[] = [];
    const inconsistencies: string[] = [];
    const flags: string[] = [];

    if (!claim.location) missingInformation.push("Schadenort fehlt.");
    if (documents.length === 0) missingInformation.push("Keine Dokumente vorhanden.");
    if (claim.amountCents === null) missingInformation.push("Schadensumme fehlt.");

    if (claim.amountCents !== null && claim.amountCents > 10_000_00) {
      flags.push("Hoher Schadenbetrag (> CHF 10'000) — erhöhte Prüfung empfohlen.");
    }

    const descriptionMentionsAmount = /\d{2,}/.test(claim.description);
    if (claim.amountCents !== null && !descriptionMentionsAmount) {
      inconsistencies.push("Die Beschreibung enthält keine erkennbare Zahlenangabe, obwohl ein Betrag gemeldet wurde.");
    }

    const extractedFields: Record<string, string | number | null> = {
      claimType: claim.claimType,
      incidentDate: claim.incidentDate,
      location: claim.location,
      amountCents: claim.amountCents,
      documentCount: documents.length,
    };

    const hasBlockers = missingInformation.length > 0 || inconsistencies.length > 0;
    const recommendedNextAction: ClaimAnalysisOutput["recommendedNextAction"] = hasBlockers
      ? "REQUEST_MORE_INFORMATION"
      : flags.length > 0
        ? "ESCALATE_MANUAL_REVIEW"
        : "APPROVE_CANDIDATE";

    const summary = `Schadenfall vom Typ "${claim.claimType}" mit ${documents.length} Dokument(en). ${
      hasBlockers ? "Es fehlen Angaben oder es bestehen Unstimmigkeiten." : "Angaben erscheinen vollständig."
    }`;

    const draftResponse = `Sehr geehrte Damen und Herren\n\nBesten Dank für Ihre Schadenmeldung (${claim.claimType}). Wir haben Ihre Angaben erhalten und prüfen den Fall. ${
      missingInformation.length > 0
        ? "Für die weitere Bearbeitung benötigen wir noch folgende Angaben: " + missingInformation.join(", ")
        : "Wir melden uns, sobald die Prüfung abgeschlossen ist."
    }\n\nFreundliche Grüsse\nIhr ClaimAI Team`;

    return {
      claimType: claim.claimType,
      extractedFields,
      missingInformation,
      inconsistencies,
      flags,
      modelAssessmentScore: hasBlockers ? 0.4 : 0.82,
      summary,
      recommendedNextAction,
      draftResponse,
      reasoningSummary: `Bewertung basiert auf ${documents.length} Dokument(en), Schadentyp, Betrag und Vollständigkeit der Pflichtfelder.`,
    };
  }
}
