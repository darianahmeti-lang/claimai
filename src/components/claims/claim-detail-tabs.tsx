"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiFetch } from "@/lib/csrf-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { FileDropzone } from "@/components/claim-wizard/file-dropzone";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import { STATUS_LABEL } from "@/components/claims/status-badge";
import { AI_STATUS_LABEL, EMAIL_STATUS_LABEL, labelFor } from "@/domain/labels";
import { Bot, Download, Eye, Trash2 } from "lucide-react";
import { useEffect } from "react";
import type { ClaimStatus } from "@prisma/client";
import { AiAnalysisPanel } from "@/components/claims/ai-analysis-panel";
import { isClaimAnalysisV2 } from "@/ai/analysis/schema";

const TABS = ["Übersicht", "Dokumente", "AI-Analyse", "Kommunikation", "Audit-Log"] as const;
/** Internal working tools; the server does not send their data to policyholders either. */
const STAFF_ONLY_TABS = new Set<(typeof TABS)[number]>(["AI-Analyse", "Audit-Log"]);

// The claim object comes from a server component via JSON.parse(JSON.stringify(...)),
// so Dates are ISO strings here — this loose shape reflects that.
export function ClaimDetailTabs({
  claim,
  agents,
  canManage,
  canApprove,
  statusChanges,
  decisionsReserved,
  isCustomer,
}: {
  claim: any;
  agents: { id: string; name: string }[];
  canManage: boolean;
  canApprove: boolean;
  /** Status changes this user may make from the claim's current status, computed on the server. */
  statusChanges: ClaimStatus[];
  /** Whether further changes from this status exist that only management may make. */
  decisionsReserved: boolean;
  isCustomer: boolean;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Übersicht");
  const router = useRouter();
  const visibleTabs = TABS.filter((t) => !isCustomer || !STAFF_ONLY_TABS.has(t));
  const tabId = (t: string) => `tab-${t.replace(/[^A-Za-z]/g, "")}`;

  // WAI-ARIA tabs: arrow keys move between tabs, Home/End jump to the ends.
  function onTabKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    const i = visibleTabs.indexOf(tab);
    const next =
      e.key === "ArrowRight" ? visibleTabs[(i + 1) % visibleTabs.length]
      : e.key === "ArrowLeft" ? visibleTabs[(i - 1 + visibleTabs.length) % visibleTabs.length]
      : e.key === "Home" ? visibleTabs[0]
      : e.key === "End" ? visibleTabs[visibleTabs.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(tabId(next))?.focus();
  }

  return (
    <div>
      <div role="tablist" aria-label="Bereiche des Falls" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {visibleTabs.map((t) => (
          <button
            key={t}
            id={tabId(t)}
            type="button"
            role="tab"
            aria-selected={tab === t}
            aria-controls="fall-bereich"
            tabIndex={tab === t ? 0 : -1}
            onClick={() => setTab(t)}
            onKeyDown={onTabKey}
            className={`shrink-0 whitespace-nowrap px-4 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${tab === t ? "border-b-2 border-slate-900 text-slate-900" : "text-slate-500 hover:text-slate-700"}`}
          >
            {t}
          </button>
        ))}
      </div>

      <div id="fall-bereich" role="tabpanel" aria-labelledby={tabId(tab)}>

      {tab === "Übersicht" && (
        <OverviewTab
          claim={claim}
          agents={agents}
          canManage={canManage}
          canApprove={canApprove}
          statusChanges={statusChanges}
          decisionsReserved={decisionsReserved}
          onChanged={() => router.refresh()}
        />
      )}
      {tab === "Dokumente" && <DocumentsTab claim={claim} canManage={canManage} onChanged={() => router.refresh()} />}
      {tab === "AI-Analyse" && !isCustomer && <AiTab claim={claim} canManage={canManage} onChanged={() => router.refresh()} />}
      {tab === "Kommunikation" && <CommunicationTab claim={claim} isCustomer={isCustomer} canManage={canManage} />}
      {tab === "Audit-Log" && !isCustomer && <AuditTab claimId={claim.id} />}
      </div>
    </div>
  );
}

function OverviewTab({ claim, agents, canManage, canApprove, statusChanges, decisionsReserved, onChanged }: any) {
  const [reason, setReason] = useState("");

  async function transition(toStatus: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}`, {
      method: "PATCH",
      body: JSON.stringify({ action: "TRANSITION_STATUS", toStatus, reason: reason || undefined }),
    });
    if (!res.ok) {
      // The API answers refusals with a specific German message (permission,
      // invalid transition, missing reason); show that rather than a generic
      // failure. A body that is not JSON must not hide the refusal either.
      const j = await res.json().catch(() => null);
      toast.error(j?.error?.message ?? "Statuswechsel fehlgeschlagen.");
      return;
    }
    toast.success("Status aktualisiert.");
    onChanged();
  }

  async function assign(assigneeUserId: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}`, {
      method: "PATCH",
      body: JSON.stringify({ action: "ASSIGN", assigneeUserId: assigneeUserId || null }),
    });
    if (res.ok) {
      toast.success("Zuweisung aktualisiert.");
      onChanged();
    }
  }

  async function retryEmail() {
    const res = await apiFetch(`/api/v1/claims/${claim.id}/email/retry`, { method: "POST" });
    if (res.ok) toast.success("E-Mail wird erneut gesendet.");
  }

  async function patch(body: Record<string, unknown>, successMessage: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}`, { method: "PATCH", body: JSON.stringify(body) });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(j?.error?.message ?? "Aktion fehlgeschlagen.");
      return;
    }
    toast.success(successMessage);
    onChanged();
  }

  function toCents(value: string): number | null {
    const normalised = value.replace(",", ".").trim();
    if (normalised === "") return null;
    const major = Number(normalised);
    if (!Number.isFinite(major)) return null;
    return Math.round(major * 100);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle>Beschreibung</CardTitle></CardHeader>
        <CardContent className="whitespace-pre-wrap text-sm text-slate-700">{claim.description}</CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Ort</span><span>{claim.location ?? "—"}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Policennummer</span><span>{claim.policyNumber ?? "—"}</span></div>
          {claim.coverage?.warning && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span className="font-semibold">Deckungshinweis:</span> {claim.coverage.message} Bitte vor der Entscheidung prüfen.
            </p>
          )}
          {claim.aiStatus && <div className="flex justify-between"><span className="text-slate-500">AI-Status</span><span>{labelFor(AI_STATUS_LABEL, claim.aiStatus)}</span></div>}
          {claim.emailStatus && <div className="flex justify-between items-center">
            <span className="text-slate-500">E-Mail-Status</span>
            <span className="flex items-center gap-2">
              {labelFor(EMAIL_STATUS_LABEL, claim.emailStatus)}
              {claim.emailStatus === "FAILED" && canManage && (
                <Button size="sm" variant="outline" onClick={retryEmail}>Erneut senden</Button>
              )}
            </span>
          </div>}
        </CardContent>
      </Card>

      {canManage && (
        <Card className="lg:col-span-3">
          <CardHeader><CardTitle>Bearbeitung</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="mb-1 block text-xs text-slate-500">Zuweisen an</label>
                <Select defaultValue={claim.assignedUserId ?? ""} onChange={(e) => assign(e.target.value)}>
                  <option value="">Nicht zugewiesen</option>
                  {agents.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </div>
              <div className="flex-1 min-w-48">
                <label className="mb-1 block text-xs text-slate-500">Begründung (bei Statuswechsel)</label>
                <Textarea rows={1} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional / erforderlich je nach Status" />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {statusChanges.map((status: ClaimStatus) => (
                <Button key={status} size="sm" variant="outline" onClick={() => transition(status)}>
                  {STATUS_LABEL[status]}
                </Button>
              ))}
              {statusChanges.length === 0 && !decisionsReserved && (
                <p className="text-xs text-slate-500">Für diesen Status ist kein weiterer Statuswechsel vorgesehen.</p>
              )}
            </div>
            {decisionsReserved && (
              <p className="text-xs text-slate-500">
                Genehmigen, Ablehnen, Regulieren, Abschliessen und Archivieren sind Managern und Tenant-Admins vorbehalten.
              </p>
            )}

            {claim.status === "CLOSED" && canApprove && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <p className="mb-2 text-xs text-slate-600">
                  Wiedereröffnung eines abgeschlossenen Falls — eine Begründung ist erforderlich und wird im Audit-Log festgehalten.
                </p>
                <Button
                  size="sm"
                  onClick={() => {
                    if (!reason.trim()) {
                      toast.error("Bitte zuerst eine Begründung erfassen.");
                      return;
                    }
                    patch({ action: "REOPEN", reason }, "Fall wiedereröffnet.");
                  }}
                >
                  Fall wiedereröffnen
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canManage && <SettlementCard claim={claim} canApprove={canApprove} patch={patch} toCents={toCents} />}
    </div>
  );
}

/**
 * Records what the insurer decided financially. No payment is executed
 * anywhere here — marking a claim paid books that it happened elsewhere.
 */
function SettlementCard({ claim, canApprove, patch, toCents }: any) {
  const [reserve, setReserve] = useState(claim.reserveAmountCents != null ? String(claim.reserveAmountCents / 100) : "");
  const [approved, setApproved] = useState(claim.approvedAmountCents != null ? String(claim.approvedAmountCents / 100) : "");
  const [deductible, setDeductible] = useState(claim.deductibleCents != null ? String(claim.deductibleCents / 100) : "");

  const money = (cents: number | null | undefined) =>
    cents == null ? "—" : `${(cents / 100).toFixed(2)} ${claim.currency}`;
  const net = claim.approvedAmountCents == null ? null : Math.max(0, claim.approvedAmountCents - (claim.deductibleCents ?? 0));

  return (
    <Card className="lg:col-span-3">
      <CardHeader><CardTitle>Regulierung</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          <div><span className="block text-xs text-slate-500">Gemeldete Summe</span>{money(claim.amountCents)}</div>
          <div><span className="block text-xs text-slate-500">Reserve</span>{money(claim.reserveAmountCents)}</div>
          <div><span className="block text-xs text-slate-500">Genehmigt</span>{money(claim.approvedAmountCents)}</div>
          <div><span className="block text-xs text-slate-500">Auszahlung nach Selbstbehalt</span>{money(net)}</div>
        </div>

        <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
          <div>
            <label className="mb-1 block text-xs text-slate-500">Reserve ({claim.currency})</label>
            <Input value={reserve} onChange={(e) => setReserve(e.target.value)} inputMode="decimal" className="w-36" />
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const cents = toCents(reserve);
              if (cents == null) { toast.error("Bitte einen gültigen Betrag erfassen."); return; }
              patch({ action: "SET_RESERVE", reserveAmountCents: cents }, "Reserve gespeichert.");
            }}
          >
            Reserve speichern
          </Button>
        </div>

        {canApprove ? (
          <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
            <div>
              <label className="mb-1 block text-xs text-slate-500">Genehmigter Betrag ({claim.currency})</label>
              <Input value={approved} onChange={(e) => setApproved(e.target.value)} inputMode="decimal" className="w-36" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Selbstbehalt ({claim.currency})</label>
              <Input value={deductible} onChange={(e) => setDeductible(e.target.value)} inputMode="decimal" className="w-36" />
            </div>
            <Button
              size="sm"
              onClick={() => {
                const cents = toCents(approved);
                if (cents == null) { toast.error("Bitte einen gültigen Betrag erfassen."); return; }
                patch(
                  { action: "SET_APPROVED_AMOUNT", approvedAmountCents: cents, deductibleCents: toCents(deductible) },
                  "Genehmigter Betrag gespeichert.",
                );
              }}
            >
              Betrag genehmigen
            </Button>
            {claim.status === "SETTLEMENT" && (
              <Button size="sm" variant="outline" onClick={() => patch({ action: "MARK_PAID" }, "Als bezahlt markiert.")}>
                Als bezahlt markieren
              </Button>
            )}
          </div>
        ) : (
          <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">
            Die Genehmigung eines Auszahlungsbetrags ist Managern und Tenant-Admins vorbehalten.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function DocumentsTab({ claim, canManage, onChanged }: any) {
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);

  async function upload() {
    if (files.length === 0) return;
    setUploading(true);
    const formData = new FormData();
    for (const f of files) formData.append("files", f);
    const res = await apiFetch(`/api/v1/claims/${claim.id}/documents`, { method: "POST", body: formData });
    setUploading(false);
    if (res.ok) {
      toast.success("Dokumente hochgeladen.");
      setFiles([]);
      onChanged();
    } else {
      toast.error("Upload fehlgeschlagen.");
    }
  }

  async function remove(documentId: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}/documents/${documentId}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Dokument gelöscht.");
      onChanged();
    }
  }

  const SCAN_LABEL: Record<string, string> = {
    UPLOADED: "Wird geprüft…",
    SCANNING: "Wird geprüft…",
    CLEAN: "Verfügbar",
    INFECTED: "Abgelehnt (Malware erkannt)",
    REJECTED: "Abgelehnt",
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Neues Dokument hochladen</CardTitle></CardHeader>
        <CardContent>
          <FileDropzone files={files} onChange={setFiles} />
          <Button className="mt-3" onClick={upload} disabled={uploading || files.length === 0}>
            {uploading ? "Wird hochgeladen…" : "Hochladen"}
          </Button>
        </CardContent>
      </Card>
      <div className="space-y-2">
        {claim.documents.length === 0 && <p className="text-sm text-slate-500">Keine Dokumente vorhanden.</p>}
        {claim.documents.map((doc: any) => (
          <div key={doc.id} className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-4 py-3 text-sm">
            <div>
              <div className="font-medium text-slate-900">{doc.sanitizedFilename}</div>
              <div className="text-xs text-slate-500">{(doc.size / 1024).toFixed(0)} KB · {SCAN_LABEL[doc.scanStatus] ?? doc.scanStatus}</div>
            </div>
            <div className="flex items-center gap-2">
              {doc.scanStatus === "CLEAN" && (
                <>
                {["application/pdf", "image/jpeg", "image/png"].includes(doc.mimeType) && (
                  <a
                    href={`/api/v1/claims/${claim.id}/documents/${doc.id}/download?preview=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded p-2 text-slate-500 hover:bg-slate-100"
                    aria-label={`${doc.originalFilename} ansehen`}
                  >
                    <Eye className="h-4 w-4" />
                  </a>
                )}
                <a href={`/api/v1/claims/${claim.id}/documents/${doc.id}/download`} className="rounded p-2 text-slate-500 hover:bg-slate-100" aria-label={`${doc.originalFilename} herunterladen`}>
                  <Download className="h-4 w-4" />
                </a>
                </>
              )}
              {canManage && (
                <button onClick={() => remove(doc.id)} className="rounded p-2 text-slate-500 hover:bg-slate-100" aria-label="Löschen">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AiTab({ claim, canManage, onChanged }: any) {
  const [triggering, setTriggering] = useState(false);
  const latestRun = claim.aiRuns?.[0];
  const output = latestRun?.output;

  async function triggerAnalysis() {
    setTriggering(true);
    const res = await apiFetch(`/api/v1/claims/${claim.id}/analyze`, { method: "POST" });
    setTriggering(false);
    if (res.ok) {
      toast.success("AI-Analyse gestartet.");
      onChanged();
    } else {
      const j = await res.json();
      toast.error(j?.error?.message ?? "Fehler beim Starten der Analyse.");
    }
  }

  async function reviewFinding(findingIndex: number, decision: "CONFIRMED" | "DISMISSED", reason?: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}/ai-runs/${latestRun.id}/finding-reviews`, {
      method: "POST",
      body: JSON.stringify({ findingIndex, decision, reason }),
    });
    if (!res.ok) {
      toast.error("Bewertung konnte nicht gespeichert werden.");
      return false;
    }
    toast.success(decision === "CONFIRMED" ? "Befund bestätigt." : "Befund verworfen.");
    onChanged();
    return true;
  }
  const reviews = (latestRun?.findingReviews ?? []).map((r: any) => ({
    findingIndex: r.findingIndex,
    decision: r.decision,
    reason: r.reason,
    reviewerName: r.reviewer ? `${r.reviewer.firstName ?? ""} ${r.reviewer.lastName ?? ""}`.trim() || r.reviewer.email : null,
  }));

  const [overriding, setOverriding] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  async function decide(decision: "ACCEPTED" | "OVERRIDDEN") {
    if (decision === "OVERRIDDEN" && !overrideReason.trim()) return;
    const res = await apiFetch(`/api/v1/claims/${claim.id}/ai-runs/${latestRun.id}/decision`, {
      method: "POST",
      body: JSON.stringify({ decision, overrideReason: decision === "OVERRIDDEN" ? overrideReason.trim() : undefined }),
    });
    if (res.ok) {
      toast.success("Entscheidung gespeichert.");
      setOverriding(false);
      setOverrideReason("");
      onChanged();
    } else {
      toast.error("Entscheidung konnte nicht gespeichert werden.");
    }
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <Button size="sm" onClick={triggerAnalysis} disabled={triggering}>
          <Bot className="h-4 w-4" /> {triggering ? "Wird gestartet…" : "AI-Analyse (erneut) starten"}
        </Button>
      )}

      {!latestRun && <p className="text-sm text-slate-500">Noch keine AI-Analyse durchgeführt.</p>}

      {latestRun && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>AI-Vorschlag – menschliche Prüfung erforderlich</CardTitle>
            <Badge variant={latestRun.status === "COMPLETED" ? "success" : latestRun.status === "FAILED" ? "destructive" : "info"}>
              {latestRun.status}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {latestRun.provider === "mock" && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
                <div className="font-semibold">Demo-Simulation – kein KI-Modell</div>
                <p className="mt-1 text-xs">
                  Dieses Ergebnis stammt aus der regelbasierten Demo-Auswertung von ClaimAI. Es wurde kein
                  Sprachmodell aufgerufen. Im Produktivbetrieb steht hier die Antwort des konfigurierten
                  KI-Anbieters.
                </p>
              </div>
            )}

            <p className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600">
              Dieser Vorschlag ist <strong>keine Schadenentscheidung</strong>. Er wird erst wirksam, wenn eine
              berechtigte Person ihn unten ausdrücklich übernimmt oder mit Begründung überstimmt. Beides wird im
              Audit-Log festgehalten.
            </p>

            <div className="text-xs text-slate-400">
              Modell: {latestRun.provider}/{latestRun.model} · Prompt-Version: {latestRun.promptVersion} · {formatDate(latestRun.startedAt)}
            </div>
            {latestRun.error && <p className="text-red-600">Fehler: {latestRun.error}</p>}
            {output && isClaimAnalysisV2(output) && (
              <AiAnalysisPanel
                analysis={output}
                documents={claim.documents ?? []}
                usage={latestRun.usage ?? null}
                reviews={reviews}
                onReview={canManage && latestRun.status === "COMPLETED" ? reviewFinding : undefined}
              />
            )}
            {output && !isClaimAnalysisV2(output) && <LegacyAnalysis output={output} />}

            {canManage && latestRun.status === "COMPLETED" && (
              <div className="flex gap-2 pt-2">
                {latestRun.humanDecision === "PENDING" || !latestRun.humanDecision ? (
                  overriding ? (
                    <div className="w-full space-y-2">
                      <label className="block text-xs font-medium text-slate-700" htmlFor="override-reason">
                        Begründung für die abweichende Einschätzung
                      </label>
                      <Textarea id="override-reason" rows={2} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => decide("OVERRIDDEN")} disabled={!overrideReason.trim()}>
                          Abweichung speichern
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setOverriding(false)}>
                          Abbrechen
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <Button size="sm" onClick={() => decide("ACCEPTED")}>Vorschlag übernehmen</Button>
                      <Button size="sm" variant="outline" onClick={() => setOverriding(true)}>Abweichend einschätzen</Button>
                    </>
                  )
                ) : (
                  <Badge variant={latestRun.humanDecision === "ACCEPTED" ? "success" : "warning"}>
                    Entscheidung: {latestRun.humanDecision}
                  </Badge>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Runs stored before analysis v2 keep their original format. */
function LegacyAnalysis({ output }: { output: any }) {
  const list = (items: string[] | undefined) => (
    <ul className="ml-4 list-disc text-slate-600">
      {!items?.length ? <li>Keine</li> : items.map((m, i) => <li key={i}>{m}</li>)}
    </ul>
  );
  return (
    <>
      <p className="text-xs text-slate-500">Älteres Analyseformat (v1): ohne Fundstellen und ohne Belegprüfung.</p>
      <p className="rounded-md bg-slate-50 p-3">{output.summary}</p>
      <div>
        <div className="font-medium">Fehlende Informationen</div>
        {list(output.missingInformation)}
      </div>
      <div>
        <div className="font-medium">Unstimmigkeiten</div>
        {list(output.inconsistencies)}
      </div>
      <div>
        <div className="font-medium">Risikohinweise</div>
        {list(output.flags)}
      </div>
      <div>
        <div className="font-medium">Empfohlener nächster Schritt</div>
        <Badge>{output.recommendedNextAction}</Badge>
      </div>
      <div>
        <div className="font-medium">Begründung</div>
        <p className="text-slate-600">{output.reasoningSummary}</p>
      </div>
      <div>
        <div className="font-medium">Antwortentwurf</div>
        <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3">{output.draftResponse}</p>
      </div>
    </>
  );
}

function CommunicationTab({ claim, isCustomer, canManage }: any) {
  const [body, setBody] = useState("");
  // Staff choose between a note for colleagues, a message the policyholder
  // sees in the portal, and a question e-mailed to the person who reported
  // the claim (with an answer link; they usually have no portal login).
  const [mode, setMode] = useState<"INTERNAL" | "CUSTOMER" | "REQUEST">("INTERNAL");
  const [messages, setMessages] = useState(claim.messages ?? []);
  const [requests, setRequests] = useState<any[] | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (isCustomer) return;
    apiFetch(`/api/v1/claims/${claim.id}/claimant-requests`)
      .then((r) => (r.ok ? r.json() : { requests: [] }))
      .then((j) => setRequests(j.requests ?? []))
      .catch(() => setRequests([]));
  }, [claim.id, isCustomer]);

  async function send() {
    if (!body.trim()) return;
    setSending(true);
    try {
      if (!isCustomer && mode === "REQUEST") {
        const res = await apiFetch(`/api/v1/claims/${claim.id}/claimant-requests`, {
          method: "POST",
          body: JSON.stringify({ question: body, markNeedsInformation: true }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          toast.error(json?.error?.message ?? "Rückfrage konnte nicht gesendet werden.");
          return;
        }
        toast.success("Rückfrage wird per E-Mail an die meldende Person gesendet.");
        setMessages((prev: any[]) => [...prev, { id: json.request.messageId, visibility: "CUSTOMER", authorType: "AGENT", body, createdAt: new Date().toISOString() }]);
        setRequests((prev) => [{ id: json.request.id, createdAt: new Date().toISOString(), expiresAt: json.request.expiresAt, respondedAt: null, revokedAt: null, emailPending: true }, ...(prev ?? [])]);
        setBody("");
        return;
      }
      const res = await apiFetch(`/api/v1/claims/${claim.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ body, visibility: isCustomer || mode === "CUSTOMER" ? "CUSTOMER" : "INTERNAL" }),
      });
      if (res.ok) {
        const json = await res.json();
        setMessages((prev: any[]) => [...prev, json.message]);
        setBody("");
      } else {
        const json = await res.json().catch(() => null);
        toast.error(json?.error?.message ?? "Nachricht konnte nicht gespeichert werden.");
      }
    } finally {
      setSending(false);
    }
  }

  async function revoke(requestId: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}/claimant-requests/${requestId}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Link widerrufen.");
      setRequests((prev) => (prev ?? []).map((r) => (r.id === requestId ? { ...r, revokedAt: new Date().toISOString() } : r)));
    }
  }

  const label = (m: any) =>
    m.visibility === "INTERNAL" ? "Interne Notiz" : m.authorType === "CUSTOMER" ? "Von meldender Person" : "An Kunde";

  return (
    <div className="space-y-4">
      {!isCustomer && requests && requests.length > 0 && (
        <div className="rounded-md border border-slate-200 bg-white p-3 text-sm">
          <div className="mb-2 font-medium">Rückfragen per E-Mail</div>
          <ul className="space-y-1">
            {requests.map((r) => {
              const expired = new Date(r.expiresAt) < new Date();
              const state = r.revokedAt
                ? "widerrufen"
                : r.respondedAt
                  ? `beantwortet ${formatDate(r.respondedAt)}`
                  : expired
                    ? "abgelaufen"
                    : r.emailPending
                      ? "E-Mail wird gesendet"
                      : "gesendet, offen";
              return (
                <li key={r.id} className="flex items-center justify-between gap-2">
                  <span>
                    {formatDate(r.createdAt)} · <Badge variant={r.respondedAt ? "success" : r.revokedAt || expired ? "outline" : "info"}>{state}</Badge>
                    <span className="ml-2 text-xs text-slate-500">gültig bis {formatDate(r.expiresAt)}</span>
                  </span>
                  {canManage && !r.revokedAt && !expired && (
                    <button type="button" onClick={() => revoke(r.id)} className="text-xs text-slate-600 underline hover:text-slate-900">
                      Link widerrufen
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="space-y-3">
        {messages.length === 0 && <p className="text-sm text-slate-500">Noch keine Nachrichten.</p>}
        {messages.map((m: any) => (
          <div key={m.id} className={`rounded-md border p-3 text-sm ${m.visibility === "INTERNAL" ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}>
            <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
              <Badge variant={m.visibility === "INTERNAL" ? "warning" : "outline"}>{label(m)}</Badge>
              {formatDate(m.createdAt)}
            </div>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </div>
        ))}
      </div>
      {(isCustomer || canManage) && (
        <div className="space-y-2 rounded-md border border-slate-200 p-3">
          {!isCustomer && (
            <div role="radiogroup" aria-label="Art der Nachricht" className="flex gap-4 text-sm">
              <label className="flex items-center gap-1">
                <input type="radio" name="mode" checked={mode === "INTERNAL"} onChange={() => setMode("INTERNAL")} /> Interne Notiz
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" name="mode" checked={mode === "CUSTOMER"} onChange={() => setMode("CUSTOMER")} /> Nachricht an Kunde (Portal)
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" name="mode" checked={mode === "REQUEST"} onChange={() => setMode("REQUEST")} /> Rückfrage per E-Mail an meldende Person
              </label>
            </div>
          )}
          <Textarea
            rows={3}
            aria-label="Nachricht"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={mode === "REQUEST" && !isCustomer ? "Was benötigen Sie von der meldenden Person? Sie erhält diese Frage per E-Mail mit einem Link zum Antworten und Hochladen." : "Nachricht verfassen…"}
          />
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">
              {!isCustomer && mode === "REQUEST" ? "Setzt den Fall auf «Info benötigt», sofern zulässig. Der Link ist 14 Tage gültig." : ""}
            </p>
            <Button size="sm" onClick={send} disabled={sending}>
              {!isCustomer && mode === "REQUEST" ? "Rückfrage senden" : "Speichern"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function AuditTab({ claimId }: { claimId: string }) {
  const [logs, setLogs] = useState<any[] | null>(null);

  useEffect(() => {
    fetch(`/api/v1/claims/${claimId}/audit`)
      .then((r) => r.json())
      .then((j) => setLogs(j.items ?? []));
  }, [claimId]);

  if (!logs) return <p className="text-sm text-slate-500">Wird geladen…</p>;
  if (logs.length === 0) return <p className="text-sm text-slate-500">Keine Einträge.</p>;

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
          <tr><th className="px-4 py-2">Zeit</th><th className="px-4 py-2">Benutzer</th><th className="px-4 py-2">Aktion</th><th className="px-4 py-2">Resultat</th></tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr key={log.id} className="border-t border-slate-100">
              <td className="px-4 py-2 text-slate-500">{formatDate(log.createdAt)}</td>
              <td className="px-4 py-2">{log.actor ? (log.actor.firstName ?? log.actor.email) : "System"}</td>
              <td className="px-4 py-2 font-mono text-xs">{log.action}</td>
              <td className="px-4 py-2">
                <Badge variant={log.result === "SUCCESS" ? "success" : "destructive"}>{log.result}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
