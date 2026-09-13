import type { AIProvider, AnalyzeClaimInput } from "@/ai/provider";
import type { ClaimAnalysisOutput } from "@/ai/schema";

/**
 * Deterministic mock AI provider. Used whenever AI_PROVIDER=mock (the
 * default) so the full claim → AI review → human decision workflow runs
 * end-to-end without any external AI credential (spec §101).
 *
 * It is also what a sales demo runs on when no provider key is available,
 * which is why every result carries DEMO_SIMULATION_NOTICE: the marker
 * travels inside the stored output, so a screenshot, an exported claim or
 * a glance at the risk list all show that no model produced this. The
 * run's provider/model (`mock`/`mock-heuristic-v1`) is recorded on the
 * AIRun row as well.
 *
 * The rules below only restate what is already in the claim record —
 * which fields are present, how many documents there are, whether the
 * amount is above the escalation threshold. It deliberately contains no
 * coverage assessment, no liability judgement and no payout logic.
 */

export const DEMO_SIMULATION_NOTICE =
  "DEMO-SIMULATION: regelbasierte Vorprüfung ohne KI-Modell — dient nur der Ablaufdarstellung.";

/** Amount above which the simulation asks for a closer look, in cents. */
const ESCALATION_THRESHOLD_CENTS = 10_000_00;

function formatAmount(amountCents: number | null, currency: string): string {
  if (amountCents === null) return "ohne Betragsangabe";
  return `${currency} ${(amountCents / 100).toLocaleString("de-CH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  readonly model = "mock-heuristic-v1";

  async analyzeClaim(input: AnalyzeClaimInput): Promise<ClaimAnalysisOutput> {
    const { claim, documents } = input;
    const missingInformation: string[] = [];
    const inconsistencies: string[] = [];

    // Kept separate from the returned `flags` array below: the demo marker
    // must not count as a risk finding, or it would push every otherwise
    // clean claim into ESCALATE_MANUAL_REVIEW and change the recommendation
    // the workflow acts on.
    const riskFlags: string[] = [];

    if (!claim.location) missingInformation.push("Schadenort fehlt.");
    if (documents.length === 0) missingInformation.push("Keine Dokumente vorhanden.");
    if (claim.amountCents === null) missingInformation.push("Schadensumme fehlt.");

    if (claim.amountCents !== null && claim.amountCents > ESCALATION_THRESHOLD_CENTS) {
      riskFlags.push("Hoher Schadenbetrag (> CHF 10'000) — erhöhte Prüfung empfohlen.");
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
      : riskFlags.length > 0
        ? "ESCALATE_MANUAL_REVIEW"
        : "APPROVE_CANDIDATE";

    // Only structural facts go into the text — never the free-text
    // description or location, which are claimant-supplied. That keeps the
    // simulated output made entirely of fixed templates plus values the
    // claim record already holds.
    const summary = `[${DEMO_SIMULATION_NOTICE}] Schadenfall vom Typ "${claim.claimType}", ${formatAmount(
      claim.amountCents,
      claim.currency,
    )}, ${documents.length} Dokument(e), Schadenort ${claim.location ? "erfasst" : "nicht erfasst"}. ${
      hasBlockers ? "Es fehlen Angaben oder es bestehen Unstimmigkeiten." : "Angaben erscheinen vollständig."
    }`;

    const draftResponse = `[${DEMO_SIMULATION_NOTICE}]\n\nSehr geehrte Damen und Herren\n\nBesten Dank für Ihre Schadenmeldung (${claim.claimType}). Wir haben Ihre Angaben erhalten und prüfen den Fall. ${
      missingInformation.length > 0
        ? "Für die weitere Bearbeitung benötigen wir noch folgende Angaben: " + missingInformation.join(", ")
        : "Wir melden uns, sobald die Prüfung abgeschlossen ist."
    }\n\nFreundliche Grüsse\nIhr ClaimAI Team`;

    return {
      claimType: claim.claimType,
      extractedFields,
      missingInformation,
      inconsistencies,
      // The marker leads the list so it is the first thing visible wherever
      // risk findings are shown.
      flags: [DEMO_SIMULATION_NOTICE, ...riskFlags],
      modelAssessmentScore: hasBlockers ? 0.4 : 0.82,
      summary,
      recommendedNextAction,
      draftResponse,
      reasoningSummary: `${DEMO_SIMULATION_NOTICE} Regelbasierte Auswertung von ${documents.length} Dokument(en), Schadentyp, Betrag und Vollständigkeit der Pflichtfelder — keine Modellinferenz.`,
    };
  }
}
