"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiFetch } from "@/lib/csrf-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, Textarea } from "@/components/ui/input";
import { FileDropzone } from "@/components/claim-wizard/file-dropzone";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import { STATUS_LABEL } from "@/components/claims/status-badge";
import { Bot, Download, Trash2 } from "lucide-react";
import { useEffect } from "react";

const TABS = ["Übersicht", "Dokumente", "AI-Analyse", "Kommunikation", "Audit-Log"] as const;

// The claim object comes from a server component via JSON.parse(JSON.stringify(...)),
// so Dates are ISO strings here — this loose shape reflects that.
export function ClaimDetailTabs({
  claim,
  agents,
  canManage,
  isCustomer,
}: {
  claim: any;
  agents: { id: string; name: string }[];
  canManage: boolean;
  isCustomer: boolean;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Übersicht");
  const router = useRouter();

  return (
    <div>
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium ${tab === t ? "border-b-2 border-slate-900 text-slate-900" : "text-slate-500 hover:text-slate-700"}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Übersicht" && <OverviewTab claim={claim} agents={agents} canManage={canManage} onChanged={() => router.refresh()} />}
      {tab === "Dokumente" && <DocumentsTab claim={claim} canManage={canManage} onChanged={() => router.refresh()} />}
      {tab === "AI-Analyse" && <AiTab claim={claim} canManage={canManage} onChanged={() => router.refresh()} />}
      {tab === "Kommunikation" && <CommunicationTab claim={claim} isCustomer={isCustomer} />}
      {tab === "Audit-Log" && <AuditTab claimId={claim.id} />}
    </div>
  );
}

function OverviewTab({ claim, agents, canManage, onChanged }: any) {
  const [reason, setReason] = useState("");

  async function transition(toStatus: string) {
    const res = await apiFetch(`/api/v1/claims/${claim.id}`, {
      method: "PATCH",
      body: JSON.stringify({ action: "TRANSITION_STATUS", toStatus, reason: reason || undefined }),
    });
    if (!res.ok) {
      const j = await res.json();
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
          <div className="flex justify-between"><span className="text-slate-500">AI-Status</span><span>{claim.aiStatus}</span></div>
          <div className="flex justify-between items-center">
            <span className="text-slate-500">E-Mail-Status</span>
            <span className="flex items-center gap-2">
              {claim.emailStatus}
              {claim.emailStatus === "FAILED" && canManage && (
                <Button size="sm" variant="outline" onClick={retryEmail}>Erneut senden</Button>
              )}
            </span>
          </div>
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
              {Object.entries(STATUS_LABEL).map(([status, label]) => (
                <Button key={status} size="sm" variant="outline" onClick={() => transition(status)}>{label}</Button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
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
                <a href={`/api/v1/claims/${claim.id}/documents/${doc.id}/download`} className="rounded p-2 text-slate-500 hover:bg-slate-100" aria-label="Herunterladen">
                  <Download className="h-4 w-4" />
                </a>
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

  async function decide(decision: "ACCEPTED" | "OVERRIDDEN") {
    const overrideReason = decision === "OVERRIDDEN" ? prompt("Begründung für das Override:") : undefined;
    if (decision === "OVERRIDDEN" && !overrideReason) return;
    const res = await apiFetch(`/api/v1/claims/${claim.id}/ai-runs/${latestRun.id}/decision`, {
      method: "POST",
      body: JSON.stringify({ decision, overrideReason }),
    });
    if (res.ok) {
      toast.success("Entscheidung gespeichert.");
      onChanged();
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
            <div className="text-xs text-slate-400">
              Modell: {latestRun.provider}/{latestRun.model} · Prompt-Version: {latestRun.promptVersion} · {formatDate(latestRun.startedAt)}
            </div>
            {latestRun.error && <p className="text-red-600">Fehler: {latestRun.error}</p>}
            {output && (
              <>
                <p className="rounded-md bg-slate-50 p-3">{output.summary}</p>
                <div>
                  <div className="font-medium">Fehlende Informationen</div>
                  <ul className="ml-4 list-disc text-slate-600">
                    {output.missingInformation.length === 0 ? <li>Keine</li> : output.missingInformation.map((m: string, i: number) => <li key={i}>{m}</li>)}
                  </ul>
                </div>
                <div>
                  <div className="font-medium">Unstimmigkeiten</div>
                  <ul className="ml-4 list-disc text-slate-600">
                    {output.inconsistencies.length === 0 ? <li>Keine</li> : output.inconsistencies.map((m: string, i: number) => <li key={i}>{m}</li>)}
                  </ul>
                </div>
                <div>
                  <div className="font-medium">Empfohlener nächster Schritt</div>
                  <Badge>{output.recommendedNextAction}</Badge>
                </div>
                <div>
                  <div className="font-medium">AI-Bewertungsscore (kein kalibriertes Wahrscheinlichkeitsmass)</div>
                  <div>{Math.round(output.modelAssessmentScore * 100)}%</div>
                </div>
                <div>
                  <div className="font-medium">Antwortentwurf</div>
                  <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3">{output.draftResponse}</p>
                </div>
              </>
            )}

            {canManage && latestRun.status === "COMPLETED" && (
              <div className="flex gap-2 pt-2">
                {latestRun.humanDecision === "PENDING" || !latestRun.humanDecision ? (
                  <>
                    <Button size="sm" onClick={() => decide("ACCEPTED")}>Vorschlag übernehmen</Button>
                    <Button size="sm" variant="outline" onClick={() => decide("OVERRIDDEN")}>Override</Button>
                  </>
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

function CommunicationTab({ claim, isCustomer }: any) {
  const [body, setBody] = useState("");
  const [visibility, setVisibility] = useState<"INTERNAL" | "CUSTOMER">("CUSTOMER");
  const [messages, setMessages] = useState(claim.messages ?? []);

  async function send() {
    if (!body.trim()) return;
    const res = await apiFetch(`/api/v1/claims/${claim.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ body, visibility: isCustomer ? "CUSTOMER" : visibility }),
    });
    if (res.ok) {
      const json = await res.json();
      setMessages((prev: any[]) => [...prev, json.message]);
      setBody("");
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {messages.length === 0 && <p className="text-sm text-slate-500">Noch keine Nachrichten.</p>}
        {messages.map((m: any) => (
          <div key={m.id} className={`rounded-md border p-3 text-sm ${m.visibility === "INTERNAL" ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}>
            <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
              <Badge variant={m.visibility === "INTERNAL" ? "warning" : "outline"}>{m.visibility === "INTERNAL" ? "Intern" : "Kunde"}</Badge>
              {m.authorType} · {formatDate(m.createdAt)}
            </div>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </div>
        ))}
      </div>
      <div className="space-y-2 rounded-md border border-slate-200 p-3">
        <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Nachricht verfassen…" />
        <div className="flex items-center justify-between">
          {!isCustomer && (
            <Select className="w-40" value={visibility} onChange={(e) => setVisibility(e.target.value as any)}>
              <option value="CUSTOMER">An Kunde</option>
              <option value="INTERNAL">Interne Notiz</option>
            </Select>
          )}
          <Button size="sm" onClick={send}>Senden</Button>
        </div>
      </div>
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
