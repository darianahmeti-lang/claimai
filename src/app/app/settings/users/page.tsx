"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

const ROLES = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT", "AUDITOR", "VIEWER"];
const ROLE_LABEL: Record<string, string> = {
  TENANT_ADMIN: "Admin",
  MANAGER: "Manager:in",
  CLAIMS_AGENT: "Sachbearbeitung",
  AUDITOR: "Revision (nur lesen)",
  VIEWER: "Nur lesen",
  CUSTOMER: "Kundenzugang",
};
const STATUS_LABEL: Record<string, string> = { ACTIVE: "Aktiv", INVITED: "Eingeladen", DISABLED: "Deaktiviert" };

export default function UsersPage() {
  const [members, setMembers] = useState<any[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("CLAIMS_AGENT");

  async function load() {
    const res = await fetch("/api/v1/tenant/users");
    const j = await res.json();
    setMembers(j.members ?? []);
  }
  useEffect(() => { load(); }, []);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/tenant/users", { method: "POST", body: JSON.stringify({ email, role }) });
    if (res.ok) {
      toast.success("Einladung erstellt.");
      setEmail("");
      load();
    } else {
      const j = await res.json();
      toast.error(j?.error?.message ?? "Fehler beim Einladen.");
    }
  }

  async function changeRole(userId: string, newRole: string) {
    const res = await apiFetch(`/api/v1/tenant/users/${userId}/role`, { method: "PATCH", body: JSON.stringify({ role: newRole }) });
    if (res.ok) {
      toast.success("Rolle aktualisiert.");
    } else {
      const j = await res.json().catch(() => null);
      toast.error(j?.error?.message ?? "Rolle konnte nicht geändert werden.");
    }
    load();
  }

  async function setActive(userId: string, active: boolean) {
    if (!active && !confirm("Zugang deaktivieren? Die Person wird sofort abgemeldet und kann den Mandanten nicht mehr öffnen.")) return;
    const res = await apiFetch(`/api/v1/tenant/users/${userId}/status`, { method: "PATCH", body: JSON.stringify({ active }) });
    const j = await res.json().catch(() => null);
    if (res.ok) toast.success(active ? "Zugang reaktiviert." : "Zugang deaktiviert.");
    else toast.error(j?.error?.message ?? "Aktion fehlgeschlagen.");
    load();
  }

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Team</h1>
      <Card>
        <CardHeader><CardTitle>Benutzer einladen</CardTitle></CardHeader>
        <CardContent>
          <form className="flex flex-wrap items-end gap-3" onSubmit={invite}>
            <div>
              <Label htmlFor="email">E-Mail</Label>
              <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="role">Rolle</Label>
              <Select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </Select>
            </div>
            <Button type="submit">Einladen</Button>
          </form>
        </CardContent>
      </Card>
      <div className="rounded-lg border border-slate-200 bg-white">
        {members.map((m) => (
          <div key={m.id} className="flex items-center justify-between border-b border-slate-100 px-4 py-3 last:border-0">
            <div>
              <div className="font-medium text-slate-900">{m.user.email}</div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Badge variant={m.status === "ACTIVE" ? "success" : m.status === "DISABLED" ? "outline" : "warning"}>{STATUS_LABEL[m.status] ?? m.status}</Badge>
                {m.user.mfaEnabled && <Badge variant="info">MFA aktiv</Badge>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {m.role === "CUSTOMER" ? (
                <span className="text-sm text-slate-500">{ROLE_LABEL.CUSTOMER}</span>
              ) : (
                <Select
                  className="w-48"
                  aria-label={`Rolle von ${m.user.email}`}
                  value={m.role}
                  disabled={m.status === "DISABLED"}
                  onChange={(e) => changeRole(m.user.id, e.target.value)}
                >
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </Select>
              )}
              <Button size="sm" variant="outline" onClick={() => setActive(m.user.id, m.status === "DISABLED")}>
                {m.status === "DISABLED" ? "Reaktivieren" : "Deaktivieren"}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
