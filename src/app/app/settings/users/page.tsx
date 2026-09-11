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
      load();
    }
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
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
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
                <Badge variant={m.status === "ACTIVE" ? "success" : "warning"}>{m.status}</Badge>
                {m.user.mfaEnabled && <Badge variant="info">MFA aktiv</Badge>}
              </div>
            </div>
            <Select className="w-40" value={m.role} onChange={(e) => changeRole(m.user.id, e.target.value)}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </div>
        ))}
      </div>
    </div>
  );
}
