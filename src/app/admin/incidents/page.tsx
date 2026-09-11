"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/csrf-client";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<any[]>([]);
  const [severity, setSeverity] = useState("LOW");
  const [description, setDescription] = useState("");

  async function load() {
    const res = await fetch("/api/v1/admin/security-incidents");
    const j = await res.json();
    setIncidents(j.incidents ?? []);
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/admin/security-incidents", { method: "POST", body: JSON.stringify({ severity, description }) });
    if (res.ok) {
      toast.success("Vorfall erfasst.");
      setDescription("");
      load();
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Sicherheitsvorfälle</h1>
      <Card>
        <CardHeader><CardTitle>Neuen Vorfall erfassen</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-3" onSubmit={create}>
            <Select value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="LOW">LOW</option><option value="MEDIUM">MEDIUM</option><option value="HIGH">HIGH</option><option value="CRITICAL">CRITICAL</option>
            </Select>
            <Textarea required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Beschreibung des Vorfalls" />
            <Button type="submit">Erfassen</Button>
          </form>
        </CardContent>
      </Card>
      <div className="rounded-lg border border-slate-200 bg-white">
        {incidents.length === 0 && <p className="p-4 text-sm text-slate-500">Keine Vorfälle erfasst.</p>}
        {incidents.map((i) => (
          <div key={i.id} className="border-b border-slate-100 px-4 py-3 last:border-0 text-sm">
            <div className="flex items-center justify-between">
              <Badge variant={i.severity === "CRITICAL" || i.severity === "HIGH" ? "destructive" : "warning"}>{i.severity}</Badge>
              <span className="text-xs text-slate-400">{formatDate(i.detectedAt)}</span>
            </div>
            <p className="mt-1">{i.description}</p>
            <Badge className="mt-1" variant="outline">{i.status}</Badge>
          </div>
        ))}
      </div>
    </div>
  );
}
