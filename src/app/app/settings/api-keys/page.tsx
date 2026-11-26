"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [days, setDays] = useState("365");
  const [newKey, setNewKey] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/v1/tenant/api-keys");
    const j = await res.json();
    // Expiry state is computed once per load, not during render.
    const now = Date.now();
    setKeys(
      (j.keys ?? []).map((k: any) => {
        const left = k.expiresAt ? new Date(k.expiresAt).getTime() - now : null;
        return { ...k, expired: left !== null && left <= 0, expiresSoon: left !== null && left > 0 && left < 14 * 86_400_000 };
      }),
    );
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/tenant/api-keys", { method: "POST", body: JSON.stringify({ name, expiresInDays: Number(days) }) });
    const j = await res.json();
    if (res.ok) {
      setNewKey(j.apiKey);
      setName("");
      load();
    } else {
      toast.error(j?.error?.message ?? "Fehler.");
    }
  }

  async function revoke(id: string) {
    const res = await apiFetch(`/api/v1/tenant/api-keys/${id}`, { method: "DELETE" });
    if (res.ok) load();
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">API-Keys</h1>
      {newKey && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-5 text-sm">
            <p className="font-medium text-amber-900">Dieser Schlüssel wird nur einmal angezeigt — jetzt kopieren:</p>
            <code className="mt-2 block break-all rounded bg-white p-2">{newKey}</code>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Neuen Schlüssel erstellen</CardTitle></CardHeader>
        <CardContent>
          <form className="flex items-end gap-3" onSubmit={create}>
            <div className="flex-1">
              <Label htmlFor="name">Name</Label>
              <Input id="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="z.B. Integration XY" />
            </div>
            <div>
              <Label htmlFor="days">Gültig</Label>
              <Select id="days" value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="30">30 Tage</option>
                <option value="90">90 Tage</option>
                <option value="180">180 Tage</option>
                <option value="365">1 Jahr</option>
              </Select>
            </div>
            <Button type="submit">Erstellen</Button>
          </form>
          <p className="mt-2 text-xs text-slate-500">Berechtigung: nur Lesen von Schadenfällen (Liste und Detail). Schreiben ist über API-Keys nicht möglich.</p>
        </CardContent>
      </Card>
      <div className="rounded-lg border border-slate-200 bg-white">
        {keys.length === 0 && <p className="p-4 text-sm text-slate-500">Keine API-Keys vorhanden.</p>}
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-b border-slate-100 px-4 py-3 last:border-0 text-sm">
            <div>
              <div className="font-medium">{k.name}</div>
              <div className="text-xs text-slate-500 font-mono">{k.prefix}••••••••</div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400">
                {k.revokedAt
                  ? "Widerrufen"
                  : k.expired
                    ? `Abgelaufen am ${formatDate(k.expiresAt)}`
                    : `${k.lastUsedAt ? `Zuletzt: ${formatDate(k.lastUsedAt)}` : "Nie verwendet"}${k.expiresAt ? ` · gültig bis ${formatDate(k.expiresAt)}` : " · ohne Ablaufdatum – bitte ersetzen"}`}
                {!k.revokedAt && k.expiresSoon && (
                  <Badge variant="warning" className="ml-2">läuft bald ab</Badge>
                )}
              </span>
              {!k.revokedAt && <Button size="sm" variant="outline" onClick={() => revoke(k.id)}>Widerrufen</Button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
