"use client";

import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Copy, FileText, Image as ImageIcon, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { InvoiceAuditSection } from "@/components/claims/invoice-audit-section";
import { FindingReviewControl, type FindingReviewView, type ReviewFinding } from "@/components/claims/finding-review";
import type {
  ClaimAnalysis,
  ExtractionField,
  Finding,
  RecommendedAction,
  Verification,
  VerifiedEvidence,
} from "@/ai/analysis/schema";

/**
 * Shows a v2 claim analysis so a claims handler can check it, not just
 * read it: every extracted value with the passage it came from and
 * whether ClaimAI could find that passage in the source; which hints come
 * from fixed rules and which from the model; what the guardrails removed;
 * and the policy facts, which come from master data only.
 */

const ACTION: Record<RecommendedAction, { label: string; hint: string; tone: string }> = {
  REVIEW_STANDARD: {
    label: "Ordentliche Prüfung",
    hint: "Angaben vollständig und stimmig — reguläre Bearbeitung.",
    tone: "border-emerald-300 bg-emerald-50 text-emerald-900",
  },
  REVIEW_WITH_ATTENTION: {
    label: "Prüfung mit besonderem Augenmerk",
    hint: "Widersprüche, Auffälligkeiten oder nicht belegte Angaben — bitte die markierten Punkte prüfen.",
    tone: "border-amber-300 bg-amber-50 text-amber-900",
  },
  REQUEST_MORE_INFORMATION: {
    label: "Angaben nachfordern",
    hint: "Für die Bearbeitung fehlen Angaben oder Belege.",
    tone: "border-blue-300 bg-blue-50 text-blue-900",
  },
  REFER_TO_SPECIALIST: {
    label: "An Fachstelle übergeben",
    hint: "Ernsthafte Hinweise, die eine spezialisierte Stelle prüfen sollte.",
    tone: "border-red-300 bg-red-50 text-red-900",
  },
};

const FIELD_LABEL: Record<ExtractionField | "claimedAmount", string> = {
  incidentDate: "Schadendatum",
  incidentLocation: "Schadenort",
  postalCode: "PLZ",
  municipality: "Gemeinde",
  canton: "Kanton",
  damageCause: "Schadenursache",
  policyNumber: "Policennummer",
  vehiclePlate: "Kontrollschild",
  policeReportNumber: "Polizeirapport-Nr.",
  claimedAmount: "Geltend gemachter Betrag",
};

const VERIFICATION: Record<Verification, { label: string; variant: "success" | "warning" | "destructive" | "info" | "outline" }> = {
  VERIFIED: { label: "Belegt", variant: "success" },
  IMAGE_SOURCE: { label: "Aus Bild – visuell prüfen", variant: "info" },
  MISMATCH: { label: "Beleg passt nicht", variant: "destructive" },
  UNVERIFIED: { label: "Nicht belegt", variant: "warning" },
  NOT_FOUND: { label: "Keine Angabe", variant: "outline" },
};

const DOC_TYPE: Record<string, string> = {
  INVOICE: "Rechnung",
  QUOTE: "Offerte",
  POLICE_REPORT: "Polizeirapport",
  PHOTO: "Foto",
  MEDICAL: "Medizinisch",
  TRAVEL: "Reise",
  CORRESPONDENCE: "Korrespondenz",
  INVENTORY: "Inventar/Liste",
  OTHER: "Sonstiges",
};

const SEVERITY: Record<Finding["severity"], { label: string; variant: "destructive" | "warning" | "outline" }> = {
  HIGH: { label: "Hoch", variant: "destructive" },
  MEDIUM: { label: "Mittel", variant: "warning" },
  LOW: { label: "Tief", variant: "outline" },
};

const KIND: Record<Finding["kind"], string> = { INCONSISTENCY: "Widerspruch", ANOMALY: "Auffälligkeit", SECURITY: "Sicherheit" };

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function EvidenceList({ evidence, filenames }: { evidence: VerifiedEvidence[]; filenames: Map<string, string> }) {
  if (!evidence.length) return <span className="text-xs text-slate-400">kein Beleg angegeben</span>;
  return (
    <ul className="space-y-1">
      {evidence.map((e, i) => (
        <li key={i} className="text-xs">
          <span className="text-slate-500">
            {e.source === "CLAIM_FORM" ? "Formular" : (filenames.get(e.documentId ?? "") ?? "unbekanntes Dokument")}:
          </span>{" "}
          <q className={e.found ? "text-slate-700" : "text-slate-500 line-through decoration-amber-500"}>{e.quote}</q>
          {!e.found && <span className="ml-1 text-amber-700">(Zitat nicht im Text gefunden)</span>}
        </li>
      ))}
    </ul>
  );
}

export function AiAnalysisPanel({
  analysis,
  documents,
  usage,
  reviews = [],
  onReview,
}: {
  analysis: ClaimAnalysis;
  documents: { id: string; originalFilename: string }[];
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    attempts: number;
    latencyMs: number;
    invoiceExtraction?: { usedModel: string | null; fallbackReasons: string[] } | null;
  } | null;
  reviews?: FindingReviewView[];
  onReview?: ReviewFinding;
}) {
  const filenames = new Map(documents.map((d) => [d.id, d.originalFilename]));
  for (const d of analysis.documents) if (d.filename) filenames.set(d.documentId, d.filename);
  const action = ACTION[analysis.recommendation.action];
  const raised = analysis.recommendation.action !== analysis.recommendation.modelAction;
  const q = analysis.quality;
  const fields = [
    ...(Object.keys(FIELD_LABEL).filter((k) => k !== "claimedAmount") as ExtractionField[]).map((k) => ({
      key: k,
      value: analysis.extraction[k].value,
      evidence: analysis.extraction[k].evidence,
      verification: analysis.extraction[k].verification,
    })),
    {
      key: "claimedAmount" as const,
      value: analysis.extraction.claimedAmount.amount
        ? `${analysis.extraction.claimedAmount.currency ?? ""} ${analysis.extraction.claimedAmount.amount}`.trim()
        : null,
      evidence: analysis.extraction.claimedAmount.evidence,
      verification: analysis.extraction.claimedAmount.verification,
    },
  ];
  // Sorted by severity; each keeps its position in the stored output, which is how a review addresses it.
  const findings = analysis.findings
    .map((f, index) => ({ ...f, index }))
    .sort((a, b) => ["HIGH", "MEDIUM", "LOW"].indexOf(a.severity) - ["HIGH", "MEDIUM", "LOW"].indexOf(b.severity));
  const reviewOf = new Map(reviews.map((r) => [r.findingIndex, r]));

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(analysis.draftResponse);
      toast.success("Antwortentwurf kopiert.");
    } catch {
      toast.error("Kopieren nicht möglich.");
    }
  }

  return (
    <div className="space-y-5 text-sm">
      <div className={`rounded-md border p-3 ${action.tone}`} data-testid="ai-recommendation">
        <div className="text-xs uppercase tracking-wide opacity-75">Empfohlener nächster Schritt</div>
        <div className="mt-0.5 text-base font-semibold">{action.label}</div>
        <p className="mt-1 text-xs">{action.hint}</p>
        {analysis.recommendation.rationale && <p className="mt-2">{analysis.recommendation.rationale}</p>}
        {raised && (
          <div className="mt-2 rounded border border-current/20 bg-white/60 p-2 text-xs">
            Das Modell empfahl «{ACTION[analysis.recommendation.modelAction].label}». Die Regelprüfung hat die Empfehlung angehoben:
            <ul className="ml-4 mt-1 list-disc">
              {analysis.recommendation.ruleReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        <div className="rounded-md border border-slate-200 p-2">
          <div className="text-xs text-slate-500">Angaben belegt</div>
          <div className="text-base font-semibold">
            {q.verifiedValues} / {q.extractedValues}
          </div>
        </div>
        <div className="rounded-md border border-slate-200 p-2">
          <div className="text-xs text-slate-500">Nicht belegt / abweichend</div>
          <div className={`text-base font-semibold ${q.unverifiedOrMismatched ? "text-amber-700" : ""}`}>{q.unverifiedOrMismatched}</div>
        </div>
        <div className="rounded-md border border-slate-200 p-2">
          <div className="text-xs text-slate-500">Aus Bildern gelesen</div>
          <div className="text-base font-semibold">{q.imageSourceValues}</div>
        </div>
        <div className="rounded-md border border-slate-200 p-2">
          <div className="text-xs text-slate-500">Ausgewertet</div>
          <div className="text-base font-semibold">
            {q.documentsAnalyzed} Dok. · {q.imagesAnalyzed} Bild(er)
          </div>
        </div>
      </div>
      {q.inputTruncated && (
        <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4" /> Nicht alle Inhalte passten in die Analyse (Text- oder Bildlimit). Gekürzte Dokumente sind unten markiert.
        </p>
      )}

      <Section title="Zusammenfassung">
        <p className="rounded-md bg-slate-50 p-3">{analysis.summary}</p>
      </Section>

      <Section title="Fehlende Informationen">
        {analysis.missingInformation.length === 0 ? (
          <p className="text-slate-500">Keine</p>
        ) : (
          <ul className="space-y-1">
            {analysis.missingInformation.map((m, i) => (
              <li key={i} className="flex items-start gap-2">
                <Badge variant="info">{m.source === "RULES" ? "Regel" : "KI"}</Badge>
                <span>
                  <strong>{m.item}</strong> — <span className="text-slate-600">{m.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Risikohinweise und Widersprüche">
        {findings.length === 0 ? (
          <p className="text-slate-500">Keine</p>
        ) : (
          <ul className="space-y-2">
            {findings.map((f) => (
              <li
                key={f.index}
                className={`rounded-md border p-2 ${reviewOf.get(f.index)?.decision === "DISMISSED" ? "border-slate-200 bg-slate-50 opacity-75" : "border-slate-200"}`}
                data-testid="finding"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {f.kind === "SECURITY" ? <ShieldAlert className="h-4 w-4 text-red-600" /> : <AlertTriangle className="h-4 w-4 text-amber-600" />}
                  <Badge variant={SEVERITY[f.severity].variant}>{SEVERITY[f.severity].label}</Badge>
                  <Badge variant="outline">{KIND[f.kind]}</Badge>
                  <Badge variant="outline">{f.source === "RULES" ? "Regelprüfung" : "KI-Modell"}</Badge>
                  {f.source === "MODEL" && <Badge variant={VERIFICATION[f.verification].variant}>{VERIFICATION[f.verification].label}</Badge>}
                </div>
                <p className="mt-1">{f.description}</p>
                {f.evidence.length > 0 && (
                  <div className="mt-1">
                    <EvidenceList evidence={f.evidence} filenames={filenames} />
                  </div>
                )}
                <FindingReviewControl index={f.index} review={reviewOf.get(f.index)} onReview={onReview} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      {analysis.invoiceAudit && analysis.invoiceAudit.documents.length > 0 && (
        <Section title="Rechnungsprüfung" aside={<span className="text-xs text-slate-500">Nachgerechnet, ohne KI</span>}>
          <InvoiceAuditSection audit={analysis.invoiceAudit} />
        </Section>
      )}

      <Section title="Extrahierte Angaben" aside={<span className="text-xs text-slate-500">Jede Angabe mit Fundstelle</span>}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-medium">Feld</th>
                <th className="py-1 pr-3 font-medium">Wert</th>
                <th className="py-1 pr-3 font-medium">Fundstelle</th>
                <th className="py-1 font-medium">Prüfung</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => (
                <tr key={f.key} className="border-t border-slate-100 align-top">
                  <td className="py-1.5 pr-3 text-slate-600">{FIELD_LABEL[f.key]}</td>
                  <td className="py-1.5 pr-3 font-medium">{f.value ?? <span className="font-normal text-slate-400">—</span>}</td>
                  <td className="py-1.5 pr-3">{f.value ? <EvidenceList evidence={f.evidence} filenames={filenames} /> : null}</td>
                  <td className="py-1.5">
                    <Badge variant={VERIFICATION[f.verification].variant}>{VERIFICATION[f.verification].label}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {analysis.lineItems.length > 0 && (
        <Section title="Positionen aus Rechnungen und Offerten">
          <table className="w-full text-left text-sm">
            <tbody>
              {analysis.lineItems.map((li, i) => (
                <tr key={i} className="border-t border-slate-100 align-top">
                  <td className="py-1.5 pr-3">
                    {li.description}
                    <div className="text-xs text-slate-500">{li.documentId ? filenames.get(li.documentId) : "Formular"}</div>
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right font-medium">
                    {li.currency} {li.amount}
                  </td>
                  <td className="py-1.5">
                    <Badge variant={VERIFICATION[li.verification].variant}>{VERIFICATION[li.verification].label}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      <Section title="Police (Stammdaten)">
        {analysis.policy ? (
          <div className="rounded-md border border-slate-200 p-3">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">Policennummer</dt>
                <dd>{analysis.policy.policyNumber}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Produkt</dt>
                <dd>{analysis.policy.productType ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Status</dt>
                <dd>{analysis.policy.status}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Laufzeit</dt>
                <dd>
                  {analysis.policy.validFrom ?? "?"} – {analysis.policy.validUntil ?? "?"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Schadendatum in Laufzeit</dt>
                <dd>{analysis.policy.incidentWithinPeriod === null ? "nicht bestimmbar" : analysis.policy.incidentWithinPeriod ? "ja" : "nein"}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-slate-500">
              Aus den Stammdaten, nicht von der KI. Die KI trifft keine Aussage zur Deckung; diese prüft die Sachbearbeitung.
            </p>
          </div>
        ) : (
          <p className="text-slate-500">Keine Police mit dem Fall verknüpft. Die KI trifft keine Aussage zur Deckung.</p>
        )}
      </Section>

      <Section title="Dokumente">
        <ul className="space-y-1">
          {analysis.documents.map((d) => (
            <li key={d.documentId} className="flex items-start gap-2">
              {DOC_TYPE[d.documentType] === "Foto" ? <ImageIcon className="mt-0.5 h-4 w-4 text-slate-400" /> : <FileText className="mt-0.5 h-4 w-4 text-slate-400" />}
              <div>
                <span className="font-medium">{d.filename ?? d.documentId}</span>{" "}
                <Badge variant="outline">{DOC_TYPE[d.documentType] ?? d.documentType}</Badge>{" "}
                {d.documentDate && (
                  <span className="text-xs text-slate-500">
                    {d.documentDate} ({VERIFICATION[d.dateVerification].label})
                  </span>
                )}
                {!d.readable && <Badge variant="warning">nicht lesbar</Badge>}
                <div className="text-xs text-slate-600">{d.summary}</div>
              </div>
            </li>
          ))}
          {analysis.skippedDocuments.map((d) => (
            <li key={d.documentId} className="flex items-start gap-2 text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4" />
              <div>
                <span className="font-medium">{d.filename}</span> — nicht ausgewertet: {d.reason}
              </div>
            </li>
          ))}
          {analysis.documents.length === 0 && analysis.skippedDocuments.length === 0 && <li className="text-slate-500">Keine Dokumente ausgewertet.</li>}
        </ul>
      </Section>

      {analysis.guardrail.events.length > 0 ? (
        <Section title="Durch Leitplanken entfernt">
          <ul className="space-y-1 text-xs">
            {analysis.guardrail.events.map((e, i) => (
              <li key={i} className="rounded border border-red-200 bg-red-50 p-2 text-red-900">
                {e.rule === "DECISION_OR_COVERAGE_STATEMENT" ? "Aussage zu Deckung oder Entscheid" : "Kontakt- oder Zahlungsangabe im Entwurf"}: «{e.excerpt}»
              </li>
            ))}
          </ul>
        </Section>
      ) : (
        <p className="flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4" /> Leitplanken geprüft: keine Aussagen zu Deckung oder Entscheid, keine fremden Kontaktdaten.
        </p>
      )}

      <Section
        title="Antwortentwurf an die meldende Person"
        aside={
          <button type="button" onClick={copyDraft} className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900">
            <Copy className="h-3.5 w-3.5" /> Kopieren
          </button>
        }
      >
        <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3">{analysis.draftResponse}</p>
        <p className="text-xs text-slate-500">Entwurf — vor dem Versand prüfen und anpassen. Wird nicht automatisch versendet.</p>
      </Section>

      {usage && (
        <p className="flex items-center gap-1 text-xs text-slate-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {usage.inputTokens !== null && `${usage.inputTokens} Eingabe- / ${usage.outputTokens ?? "?"} Ausgabe-Tokens · `}
          {usage.attempts} Versuch(e) · {(usage.latencyMs / 1000).toFixed(1)} s
          {usage.invoiceExtraction?.usedModel && (
            <span data-testid="invoice-extraction-model">
              {" "}· Rechnungen gelesen von {usage.invoiceExtraction.usedModel}
              {usage.invoiceExtraction.fallbackReasons.length > 0 && " (Rückfall auf stärkeres Modell)"}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
