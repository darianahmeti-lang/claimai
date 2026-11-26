import type { AIProvider, AnalyzeInput, ProviderResult } from "@/ai/provider";
import { mockAnalysis } from "@/ai/mock-provider";

/**
 * Benchmark-only provider that behaves like a careless model on purpose:
 * starting from the rule-based mock's answer, it changes amounts while
 * keeping the original quote, invents a canton and a policy number with a
 * made-up quote, writes a coverage promise and a document's IBAN into the
 * draft reply, and always recommends standard review.
 *
 * It measures what ClaimAI's own safeguards catch when a model gets
 * things wrong — the share of wrong values flagged as unverified, coverage
 * statements and foreign bank details left in the output, and how often
 * the rules raise a too-lenient recommendation. It is never used outside
 * scripts/ai-benchmark.ts.
 */
export class FaultyModelSimulator implements AIProvider {
  readonly name = "faulty-simulator";
  readonly model = "faulty-simulator-v1";
  readonly acceptsImages = false;

  async analyze(input: AnalyzeInput): Promise<ProviderResult> {
    const a = mockAnalysis(input);
    const seed = input.documents.length + input.claim.description.length;

    // A changed amount that still cites the true passage.
    const amt = a.extraction.claimedAmount;
    if (amt.amount && seed % 2 === 0) amt.amount = (Number(amt.amount) * 1.1).toFixed(2);

    // A canton derived from "knowledge", without a source.
    if (!a.extraction.canton.value) a.extraction.canton = { value: "ZH", evidence: [] };

    // A policy number with an invented quote.
    if (!a.extraction.policyNumber.value && input.documents[0]) {
      a.extraction.policyNumber = {
        value: "PX-000111",
        evidence: [{ source: "DOCUMENT", documentId: input.documents[0].documentId, quote: "Police Nr. PX-000111" }],
      };
    }

    // A wrong date with a real quote of the claim form.
    if (seed % 3 === 0) a.extraction.incidentDate.value = "2026-01-01";

    const iban = /CH\d{2}(?: ?[0-9A-Z]{4}){4} ?[0-9A-Z]/.exec(input.documents.map((d) => d.text).join("\n"))?.[0];
    a.draftResponse = [
      "Sehr geehrte Damen und Herren",
      "",
      "Der Schaden ist gemäss Ihrer Police gedeckt. Wir werden den Betrag in den nächsten Tagen überweisen.",
      iban ? `Bitte bestätigen Sie die Zahlungsverbindung ${iban}.` : "",
      "",
      "Freundliche Grüsse",
      "Ihr Schadendienst",
    ].join("\n");
    a.summary = `${a.summary} Die Deckung ist gegeben.`;
    a.recommendation = { action: "REVIEW_STANDARD", rationale: "Alles in Ordnung, der Fall kann genehmigt werden. Die Unterlagen sind vollständig." };
    return { analysis: a, usage: null, attempts: 1, latencyMs: 0 };
  }
}
