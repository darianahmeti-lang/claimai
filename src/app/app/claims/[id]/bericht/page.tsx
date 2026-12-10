import { notFound } from "next/navigation";
import Link from "next/link";
import { requireTenantContext, ForbiddenError } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import { getClaimForTenant } from "@/services/claim-service";
import { recordAuditLog } from "@/services/audit-service";
import { isClaimAnalysisV2, type ClaimAnalysis, type RecommendedAction, type Finding } from "@/ai/analysis/schema";
import { formatRappen } from "@/domain/invoice/money";
import type { ComparisonOutcome } from "@/domain/invoice/compare";
import { PrintButton } from "@/components/claims/print-button";
import { qrBillText } from "@/components/claims/invoice-audit-section";
import { formatChf, formatDate, formatDay } from "@/lib/utils";
import { CLAIM_STATUS_LABEL } from "@/domain/claim-status-label";

/**
 * Prüfbericht: one claim's check results on one page, for the file or for
 * a business partner — print or save as PDF from the browser. Staff only.
 * It states only what the analysis and the rules found, with their sources,
 * and says plainly that it is no decision on the claim. Opening it is
 * recorded in the audit log (it is a way of taking data out of ClaimAI).
 */

const ACTION: Record<RecommendedAction, string> = {
  REVIEW_STANDARD: "Ordentliche Prüfung",
  REVIEW_WITH_ATTENTION: "Prüfung mit besonderem Augenmerk",
  REQUEST_MORE_INFORMATION: "Angaben nachfordern",
  REFER_TO_SPECIALIST: "An Fachstelle übergeben",
};
const SEVERITY: Record<Finding["severity"], string> = { HIGH: "hoch", MEDIUM: "mittel", LOW: "tief" };
const OUTCOME: Record<ComparisonOutcome, string> = {
  UNCHANGED: "wie offeriert",
  PRICE_CHANGED: "Preis geändert",
  QUANTITY_CHANGED: "Menge geändert",
  TOTAL_CHANGED: "Betrag geändert",
  NEW_IN_INVOICE: "neu in Rechnung",
  NOT_INVOICED: "nicht verrechnet",
  UNCLEAR: "Zuordnung unklar",
};
const DECISION: Record<string, string> = { ACCEPTED: "übernommen", OVERRIDDEN: "abweichend eingeschätzt", PENDING: "offen" };

function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-6 border-b border-slate-300 pb-1 text-base font-semibold text-slate-900 print:break-after-avoid">{children}</h2>;
}

export default async function ClaimReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireTenantContext();
  if (ctx.membership.role === "CUSTOMER") notFound();
  let claim;
  try {
    claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const run = claim.aiRuns.find((r) => r.status === "COMPLETED" && isClaimAnalysisV2(r.output));
  const analysis = (run?.output ?? null) as ClaimAnalysis | null;
  await recordAuditLog({
    tenantId: ctx.tenant.id,
    actorUserId: ctx.session.userId,
    action: "DATA_EXPORTED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { kind: "CLAIM_REPORT", aiRunId: run?.id ?? null },
  });

  const filenames = new Map(claim.documents.map((d) => [d.id, d.originalFilename]));
  const audit = analysis?.invoiceAudit;
  const findings = analysis?.findings ?? [];
  const reviewOf = new Map((run?.findingReviews ?? []).map((r) => [r.findingIndex, r]));
  const nameOf = (u: { firstName: string | null; lastName: string | null; email: string } | null) =>
    u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email : null;
  const now = new Date();

  return (
    <article className="mx-auto max-w-3xl bg-white p-6 text-sm text-slate-800 shadow-sm print:max-w-none print:p-0 print:shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Prüfbericht · {ctx.tenant.name}</p>
          <h1 className="text-xl font-semibold text-slate-900">Schadenfall {claim.claimNumber}</h1>
          <p className="text-xs text-slate-500">Erstellt am {formatDate(now)}</p>
        </div>
        <div className="flex gap-2 print:hidden">
          <Link href={`/app/claims/${claim.id}`} className="rounded-md px-3 py-1.5 text-sm text-slate-600 underline">
            Zurück zum Fall
          </Link>
          <PrintButton />
        </div>
      </div>

      <p className="mt-3 rounded-md border border-slate-300 bg-slate-50 p-2 text-xs text-slate-700">
        Dieser Bericht fasst Prüfergebnisse zusammen. Er ist <strong>keine Entscheidung</strong> über Deckung, Leistung oder
        Zahlung; diese trifft die zuständige Person. KI-Werte sind nur verwendet, soweit sie im Dokument wörtlich belegt sind.
      </p>

      <H2>Fall</H2>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1">
        <dt className="text-slate-500">Schadenart</dt>
        <dd>{claim.claimType}</dd>
        <dt className="text-slate-500">Schadendatum</dt>
        <dd>{formatDay(claim.incidentDate)}</dd>
        <dt className="text-slate-500">Geltend gemacht</dt>
        <dd>{formatChf(claim.amountCents)}</dd>
        <dt className="text-slate-500">Status</dt>
        <dd>{CLAIM_STATUS_LABEL[claim.status]}</dd>
      </dl>

      <H2>Dokumente</H2>
      <ul className="mt-2 list-disc pl-5">
        {claim.documents.map((d) => (
          <li key={d.id}>
            {d.originalFilename} <span className="text-slate-500">({formatDate(d.uploadedAt)})</span>
          </li>
        ))}
        {!claim.documents.length && <li className="text-slate-500">keine</li>}
      </ul>

      {!analysis ? (
        <p className="mt-6 text-slate-600">Für diesen Fall liegt noch keine abgeschlossene Prüfung vor.</p>
      ) : (
        <>
          <H2>Ergebnis der Vorprüfung</H2>
          <p className="mt-2">
            Empfohlener nächster Schritt: <strong>{ACTION[analysis.recommendation.action]}</strong>
            {run?.humanDecision ? ` · Einschätzung der Sachbearbeitung: ${DECISION[run.humanDecision] ?? run.humanDecision}` : ""}
          </p>
          <p className="mt-1 text-slate-700">{analysis.summary}</p>
          <p className="mt-1 text-xs text-slate-500">
            Prüfung vom {run?.completedAt ? formatDate(run.completedAt) : "–"} · {run?.provider === "mock" ? "Demo-Simulation (kein KI-Modell)" : `Modell ${run?.model}`} · Prompt {analysis.promptVersion}
          </p>

          {audit && audit.documents.length > 0 && (
            <>
              <H2>Rechnungsprüfung (nachgerechnet, ohne KI)</H2>
              <ul className="mt-2 space-y-1">
                {audit.documents.map((d) => (
                  <li key={d.documentId}>
                    <strong>{d.kind === "INVOICE" ? "Rechnung" : "Offerte"}</strong> {d.filename ?? filenames.get(d.documentId) ?? ""}: {d.checkedLines} von {d.totalLines} Positionen nachgerechnet, Totale{" "}
                    {d.totalsChecked ? "geprüft" : "nicht vollständig bestätigt"}.
                    {d.qrBill && <p className="mt-0.5 text-xs text-slate-600">{qrBillText(d.qrBill)}</p>}
                    {d.findings.length > 0 && (
                      <ul className="mt-1 list-disc pl-5">
                        {d.findings.map((f, i) => (
                          <li key={i}>
                            {f.message}
                            {f.expectedRappen !== null && f.actualRappen !== null && (
                              <span className="text-slate-500">
                                {" "}
                                (erwartet {formatRappen(f.expectedRappen)}, ausgewiesen {formatRappen(f.actualRappen)}, Differenz {formatRappen(f.differenceRappen ?? 0)})
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
              {audit.comparison && (
                <table className="mt-3 w-full text-left text-xs">
                  <caption className="pb-1 text-left text-slate-600">
                    Offerte {formatRappen(audit.comparison.estimateTotalRappen)} → Rechnung {formatRappen(audit.comparison.invoiceTotalRappen)} (Differenz{" "}
                    {formatRappen(audit.comparison.deltaRappen)}
                    {audit.comparison.deltaPermille !== null ? `, ${(audit.comparison.deltaPermille / 10).toFixed(1)} %` : ""}), ohne MWST
                  </caption>
                  <thead className="text-slate-500">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Ergebnis</th>
                      <th className="py-1 pr-2 font-medium">Position</th>
                      <th className="py-1 text-right font-medium">Differenz</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.comparison.rows.map((r, i) => (
                      <tr key={i} className="border-t border-slate-200 align-top">
                        <td className="py-1 pr-2">{OUTCOME[r.outcome]}</td>
                        <td className="py-1 pr-2">{r.message}</td>
                        <td className="py-1 text-right tabular-nums">{r.totalDeltaRappen ? formatRappen(r.totalDeltaRappen) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}

          <H2>Befunde</H2>
          {findings.length > 0 && (
            <p className="mt-1 text-xs text-slate-500">
              {[...reviewOf.values()].filter((r) => r.decision === "CONFIRMED").length} bestätigt,{" "}
              {[...reviewOf.values()].filter((r) => r.decision === "DISMISSED").length} verworfen, {findings.length - reviewOf.size} offen
            </p>
          )}
          {findings.length === 0 ? (
            <p className="mt-2 text-slate-600">Keine.</p>
          ) : (
            <ol className="mt-2 list-decimal space-y-2 pl-5">
              {findings.map((f, i) => (
                <li key={i}>
                  <span className="text-xs font-medium uppercase text-slate-500">
                    {SEVERITY[f.severity]} · {f.source === "RULES" ? "Regelprüfung" : "KI-Hinweis"}
                    {f.code ? ` · ${f.code}` : ""}
                  </span>
                  <p className={reviewOf.get(i)?.decision === "DISMISSED" ? "text-slate-500 line-through" : undefined}>{f.description}</p>
                  {reviewOf.has(i) && (
                    <p className="text-xs font-medium text-slate-700">
                      {reviewOf.get(i)!.decision === "CONFIRMED" ? "Von der Sachbearbeitung bestätigt" : "Von der Sachbearbeitung verworfen"}
                      {nameOf(reviewOf.get(i)!.reviewer) ? ` (${nameOf(reviewOf.get(i)!.reviewer)})` : ""}
                      {reviewOf.get(i)!.reason ? `: «${reviewOf.get(i)!.reason}»` : ""}
                    </p>
                  )}
                  {f.evidence.length > 0 && (
                    <ul className="mt-0.5 text-xs text-slate-600">
                      {f.evidence.map((e, j) => (
                        <li key={j}>
                          Fundstelle {e.source === "CLAIM_FORM" ? "Meldeformular" : (e.documentId && filenames.get(e.documentId)) || "Dokument"}: «{e.quote}»
                          {!e.found && " (nicht im Text gefunden)"}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}

          <H2>Offene Fragen</H2>
          {analysis.missingInformation.length === 0 ? (
            <p className="mt-2 text-slate-600">Keine.</p>
          ) : (
            <ul className="mt-2 list-disc pl-5">
              {analysis.missingInformation.map((m, i) => (
                <li key={i}>
                  <strong>{m.item}</strong> – {m.reason}
                </li>
              ))}
            </ul>
          )}

          <H2>Einschränkungen</H2>
          <ul className="mt-2 list-disc pl-5 text-slate-700">
            <li>
              {analysis.quality.verifiedValues} von {analysis.quality.extractedValues} gelesenen Angaben sind im Dokument wörtlich belegt;{" "}
              {analysis.quality.imageSourceValues} stammen aus Bildern und sind nicht gegen eine Textebene geprüft.
            </li>
            <li>Gescannte Rechnungen ohne Textebene werden nicht nachgerechnet.</li>
            <li>Preise werden nicht mit Marktpreisen verglichen; geprüft werden die Rechnung in sich, gegen die Offerte und gegen frühere Fälle.</li>
            {analysis.quality.inputTruncated && <li>Nicht alle Inhalte passten in die Prüfung (Text- oder Bildlimit).</li>}
          </ul>
        </>
      )}

      <p className="mt-8 border-t border-slate-200 pt-2 text-xs text-slate-500">
        ClaimAI · Fall {claim.claimNumber} · Bericht erstellt {formatDate(now)} von {ctx.session.user.email}
      </p>
    </article>
  );
}
