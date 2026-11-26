"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/csrf-client";
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_LABEL, type WebhookEvent } from "@/lib/webhook-events";
import { toast } from "sonner";

interface Webhook {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
}

interface Delivery {
  id: string;
  event: string;
  status: string;
  attempts: number;
  responseStatus: number | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  createdAt: string;
}

const STATUS: Record<string, { label: string; variant: "success" | "warning" | "destructive" | "outline" }> = {
  DELIVERED: { label: "Zugestellt", variant: "success" },
  RETRYING: { label: "Wird wiederholt", variant: "warning" },
  FAILED: { label: "Fehlgeschlagen", variant: "destructive" },
  PENDING: { label: "Ausstehend", variant: "outline" },
};

function fetchWebhooks(): Promise<Webhook[]> {
  return fetch("/api/v1/tenant/webhooks")
    .then((r) => r.json())
    .then((j) => j.webhooks ?? []);
}

function Deliveries({ webhookId, refreshKey }: { webhookId: string; refreshKey: number }) {
  const [items, setItems] = useState<Delivery[] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/tenant/webhooks/${webhookId}/deliveries`)
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled) setItems(j.deliveries ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [webhookId, refreshKey, tick]);

  async function resend(deliveryId: string) {
    const res = await apiFetch(`/api/v1/tenant/webhooks/${webhookId}/deliveries/${deliveryId}/redeliver`, { method: "POST" });
    if (res.ok) {
      toast.success("Zustellung wird erneut versucht.");
      setTimeout(() => setTick((t) => t + 1), 1500);
    } else {
      toast.error("Erneutes Senden fehlgeschlagen.");
    }
  }

  if (!items) return <p className="px-4 pb-3 text-xs text-slate-500">Wird geladen…</p>;
  if (items.length === 0) return <p className="px-4 pb-3 text-xs text-slate-500">Noch keine Zustellungen.</p>;

  return (
    <div className="overflow-x-auto px-4 pb-3">
      <table className="w-full text-xs" data-testid={`deliveries-${webhookId}`}>
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-1 pr-3">Zeit</th>
            <th className="py-1 pr-3">Ereignis</th>
            <th className="py-1 pr-3">Status</th>
            <th className="py-1 pr-3">Versuche</th>
            <th className="py-1 pr-3">HTTP</th>
            <th className="py-1 pr-3">Hinweis</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((d) => {
            const s = STATUS[d.status] ?? STATUS.PENDING;
            return (
              <tr key={d.id} className="border-t border-slate-100">
                <td className="py-1 pr-3 whitespace-nowrap">{new Date(d.lastAttemptAt ?? d.createdAt).toLocaleString("de-CH")}</td>
                <td className="py-1 pr-3 font-mono">{d.event}</td>
                <td className="py-1 pr-3"><Badge variant={s.variant}>{s.label}</Badge></td>
                <td className="py-1 pr-3">{d.attempts}</td>
                <td className="py-1 pr-3">{d.responseStatus ?? "–"}</td>
                <td className="py-1 pr-3 text-slate-600">{d.lastError ?? ""}</td>
                <td className="py-1">
                  {(d.status === "FAILED" || d.status === "RETRYING") && (
                    <Button size="sm" variant="outline" onClick={() => resend(d.id)}>Erneut senden</Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function WebhooksPage() {
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [url, setUrl] = useState("");
  const [selectedEvents, setSelectedEvents] = useState<WebhookEvent[]>(["claim.created"]);
  const [secret, setSecret] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, number>>({});

  async function load() {
    setWebhooks(await fetchWebhooks());
  }
  useEffect(() => {
    let cancelled = false;
    fetchWebhooks().then((w) => {
      if (!cancelled) setWebhooks(w);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/tenant/webhooks", { method: "POST", body: JSON.stringify({ url, events: selectedEvents }) });
    const j = await res.json().catch(() => null);
    if (res.ok) {
      setSecret(j.secret);
      setUrl("");
      load();
    } else {
      toast.error(j?.error?.message ?? "Der Webhook konnte nicht erstellt werden.");
    }
  }

  async function remove(id: string) {
    const res = await apiFetch(`/api/v1/tenant/webhooks/${id}`, { method: "DELETE" });
    if (res.ok) load();
  }

  async function test(id: string) {
    const res = await apiFetch(`/api/v1/tenant/webhooks/${id}/test`, { method: "POST" });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(j?.error?.message ?? "Test konnte nicht gesendet werden.");
      return;
    }
    toast.success("Test-Ereignis wird gesendet.");
    // Show the log, and look again once the worker has had a moment.
    setOpen((o) => ({ ...o, [id]: (o[id] ?? 0) + 1 }));
    setTimeout(() => setOpen((o) => ({ ...o, [id]: (o[id] ?? 0) + 1 })), 2000);
  }

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Webhooks</h1>
      <p className="text-sm text-slate-600">
        ClaimAI meldet Ereignisse an Ihre Systeme. Jede Zustellung ist mit Ihrem Signing-Secret signiert (Header{" "}
        <code>X-ClaimAI-Signature</code>) und enthält nur Fall-ID, Fallnummer und Status – keine Personendaten. Details
        rufen Sie bei Bedarf über die API ab.
      </p>
      {secret && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-5 text-sm">
            <p className="font-medium text-amber-900">Signing-Secret (nur jetzt sichtbar):</p>
            <code data-testid="webhook-secret" className="mt-2 block break-all rounded bg-white p-2">{secret}</code>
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
            <div className="space-y-1 text-sm">
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectedEvents.includes(ev)}
                    onChange={(e) => setSelectedEvents((prev) => (e.target.checked ? [...prev, ev] : prev.filter((x) => x !== ev)))}
                  />
                  <span>{WEBHOOK_EVENT_LABEL[ev]}</span>
                  <code className="text-xs text-slate-500">{ev}</code>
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
          <div key={w.id} className="border-b border-slate-100 last:border-0">
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="min-w-0">
                <div className="truncate font-medium">{w.url}</div>
                <div className="mt-1 flex flex-wrap gap-1">{w.events.map((e) => <Badge key={e} variant="outline">{e}</Badge>)}</div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="outline" onClick={() => test(w.id)}>Test senden</Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setOpen((o) => (o[w.id] ? { ...o, [w.id]: 0 } : { ...o, [w.id]: 1 }))}
                >
                  {open[w.id] ? "Zustellungen ausblenden" : "Zustellungen"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => remove(w.id)}>Löschen</Button>
              </div>
            </div>
            {open[w.id] ? <Deliveries webhookId={w.id} refreshKey={open[w.id]} /> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
