"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { PRIORITY_LABEL } from "@/domain/labels";
import { describeRule } from "@/domain/rule-description";
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

/** Simple rule builder for the amount-threshold example from the spec ("if amount > X then priority = HIGH"). */
export default function RulesPage() {
  const [rules, setRules] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [threshold, setThreshold] = useState("10000");
  const [priority, setPriority] = useState("HIGH");

  async function load() {
    const res = await fetch("/api/v1/tenant/rules");
    const j = await res.json();
    setRules(j.rules ?? []);
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const definition = {
      condition: { field: "amountCents", op: "gt", value: Math.round(Number(threshold) * 100) },
      actions: [{ type: "SET_PRIORITY", value: priority }],
    };
    const res = await apiFetch("/api/v1/tenant/rules", { method: "POST", body: JSON.stringify({ name, definition }) });
    if (res.ok) {
      toast.success("Regel erstellt.");
      setName("");
      load();
    } else {
      const j = await res.json();
      toast.error(j?.error?.message ?? "Fehler.");
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Regeln</h1>
      <Card>
        <CardHeader>
          <CardTitle>Neue Regel: Betragsschwelle → Priorität</CardTitle>
          <CardDescription>Beispiel: «Wenn Schadensumme &gt; CHF X, dann Priorität = Hoch».</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={create}>
            <div className="sm:col-span-3">
              <Label htmlFor="name">Name</Label>
              <Input id="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Hohe Schadensumme" />
            </div>
            <div>
              <Label htmlFor="threshold">Schwelle (CHF)</Label>
              <Input id="threshold" type="number" min={0} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="priority">Priorität setzen auf</Label>
              <Select id="priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
                {(["MEDIUM", "HIGH", "URGENT"] as const).map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                ))}
              </Select>
            </div>
            <Button type="submit" className="sm:col-span-3">Regel erstellen</Button>
          </form>
        </CardContent>
      </Card>
      <div className="rounded-lg border border-slate-200 bg-white">
        {rules.length === 0 && <p className="p-4 text-sm text-slate-500">Keine Regeln konfiguriert.</p>}
        {rules.map((r) => (
          <div key={r.id} className="flex items-center justify-between border-b border-slate-100 px-4 py-3 last:border-0 text-sm">
            <div>
              <div className="font-medium">{r.name}</div>
              <p className="text-xs text-slate-600">{describeRule(r.definition)}</p>
            </div>
            <Badge variant={r.enabled ? "success" : "outline"}>v{r.version} {r.enabled ? "aktiv" : "inaktiv"}</Badge>
          </div>
        ))}
      </div>
    </div>
  );
}
