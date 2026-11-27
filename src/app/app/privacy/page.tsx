"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export default function PrivacyCenterPage() {
  const [exportRequestId, setExportRequestId] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function requestExport() {
    const res = await apiFetch("/api/v1/privacy/export", { method: "POST" });
    const json = await res.json();
    if (res.ok) {
      setExportRequestId(json.requestId);
      toast.success("Export wird erstellt. Dies kann einen Moment dauern.");
    } else {
      toast.error("Export konnte nicht angefordert werden.");
    }
  }

  async function checkExport() {
    if (!exportRequestId) return;
    setChecking(true);
    const res = await fetch(`/api/v1/privacy/export?requestId=${exportRequestId}`);
    const json = await res.json();
    setChecking(false);
    if (json.exportStatus === "READY") {
      setDownloadUrl(`/api/v1/privacy/export/${exportRequestId}/download`);
    } else {
      toast.info(`Status: ${json.status}`);
    }
  }

  async function requestAccountDeletion() {
    if (!confirm("Möchten Sie wirklich die Löschung Ihres Kontos beantragen? Dies kann nicht rückgängig gemacht werden.")) return;
    const res = await apiFetch("/api/v1/privacy/delete", {
      method: "POST",
      body: JSON.stringify({ targetType: "ACCOUNT" }),
    });
    if (res.ok) toast.success("Löschantrag wurde erstellt.");
    else toast.error((await res.json().catch(() => null))?.error?.message ?? "Antrag fehlgeschlagen.");
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Privacy Center</h1>
      <p className="text-sm text-slate-500">
        ClaimAI ist mit Datenschutz- und Security-Kontrollen konzipiert, die die Umsetzung Ihrer Rechte unterstützen.
        Der jeweilige Mandant bleibt für seine eigenen datenschutzrechtlichen Pflichten verantwortlich.
      </p>
      <Card>
        <CardHeader>
          <CardTitle>Meine Daten exportieren</CardTitle>
          <CardDescription>Erstellt einen JSON-Export Ihrer Daten. Der Download-Link ist zeitlich begrenzt gültig.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button onClick={requestExport}>Export anfordern</Button>
          {exportRequestId && <Button variant="outline" onClick={checkExport} disabled={checking}>{checking ? "Prüfe…" : "Status prüfen"}</Button>}
          {downloadUrl && <a href={downloadUrl} className="text-sm font-medium underline">Export herunterladen</a>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Konto löschen</CardTitle>
          <CardDescription>Beantragt die Löschung Ihres Kontos. Falls eine gesetzliche/vertragliche Aufbewahrungspflicht besteht, wird dies angezeigt.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={requestAccountDeletion}>Löschung beantragen</Button>
        </CardContent>
      </Card>
    </div>
  );
}
