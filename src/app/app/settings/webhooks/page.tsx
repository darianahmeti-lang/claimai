"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

const EVENTS = ["claim.created", "claim.updated", "claim.status_changed", "claim.ai_completed", "claim.closed"];

export default function WebhooksPage() {
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [url, setUrl] = useState("");
  const [selectedEvents, setSelectedEvents] = useState<string[]>(["claim.created"]);
  const [secret, setSecret] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/v1/tenant/webhooks");
    const j = await res.json();
    setWebhooks(j.webhooks ?? []);
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/tenant/webhooks", { method: "POST", body: JSON.stringify({ url, events: selectedEvents }) });
    const j = await res.json();
    if (res.ok) {
      setSecret(j.secret);
      setUrl("");
      load();
    } else {
      toast.error(j?.error?.message ?? "Fehler.");
    }
  }

  async function remove(id: string) {
    const res = await apiFetch(`/api/v1/tenant/webhooks/${id}`, { method: "DELETE" });
    if (res.ok) load();
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Webhooks</h1>
      {secret && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-5 text-sm">
            <p className="font-medium text-amber-900">Signing-Secret (nur jetzt sichtbar):</p>
            <code className="mt-2 block break-all rounded bg-white p-2">{secret}</code>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Neuen Webhook erstellen</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-3" onSubmit={create}>
            <div>
              <Label htmlFor="url">Ziel-URL</Label>
              <Input id="url" required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://ihre-domain.ch/webhooks/claimai" />
            </div>
            <div className="flex flex-wrap gap-3 text-sm">
              {EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={selectedEvents.includes(ev)}
                    onChange={(e) =>
                      setSelectedEvents((prev) => (e.target.checked ? [...prev, ev] : prev.filter((x) => x !== ev)))
                    }
                  />
                  {ev}
                </label>
              ))}
            </div>
            <Button type="submit">Erstellen</Button>
          </form>
        </CardContent>
      </Card>
      <div className="rounded-lg border border-slate-200 bg-white">
        {webhooks.length === 0 && <p className="p-4 text-sm text-slate-500">Keine Webhooks konfiguriert.</p>}
        {webhooks.map((w) => (
          <div key={w.id} className="flex items-center justify-between border-b border-slate-100 px-4 py-3 last:border-0 text-sm">
            <div>
              <div className="font-medium">{w.url}</div>
              <div className="mt-1 flex flex-wrap gap-1">{w.events.map((e: string) => <Badge key={e} variant="outline">{e}</Badge>)}</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => remove(w.id)}>Löschen</Button>
          </div>
        ))}
      </div>
    </div>
  );
}
