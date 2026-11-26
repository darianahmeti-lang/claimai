"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export default function AdminTenantsPage() {
  const [tenants, setTenants] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [adminEmail, setAdminEmail] = useState("");

  async function load() {
    const res = await fetch("/api/v1/admin/tenants");
    const j = await res.json();
    setTenants(j.tenants ?? []);
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/admin/tenants", { method: "POST", body: JSON.stringify({ name, slug, adminEmail: adminEmail || undefined }) });
    if (res.ok) {
      const j = await res.json();
      toast.success(j.invitedAdmin ? "Mandant erstellt. Einladung an den ersten Admin versendet." : "Mandant erstellt.");
      setName(""); setSlug(""); setAdminEmail("");
      load();
    } else {
      const j = await res.json();
      toast.error(j?.error?.message ?? "Fehler.");
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Mandanten</h1>
      <Card>
        <CardHeader><CardTitle>Neuen Mandanten erstellen</CardTitle></CardHeader>
        <CardContent>
          <form className="flex flex-wrap items-end gap-3" onSubmit={create}>
            <div><Label htmlFor="name">Name</Label><Input id="name" required value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div><Label htmlFor="slug">Slug</Label><Input id="slug" required value={slug} onChange={(e) => setSlug(e.target.value)} /></div>
            <div>
              <Label htmlFor="adminEmail">E-Mail erster Tenant-Admin</Label>
              <Input id="adminEmail" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="optional" />
            </div>
            <Button type="submit">Erstellen</Button>
          </form>
        </CardContent>
      </Card>
      <div className="rounded-lg border border-slate-200 bg-white">
        {tenants.map((t) => (
          <div key={t.id} className="flex items-center justify-between border-b border-slate-100 px-4 py-3 last:border-0 text-sm">
            <div>
              <div className="font-medium">{t.name}</div>
              <div className="text-xs text-slate-500">{t.slug} · {t._count.memberships} Benutzer · {t._count.claims} Fälle</div>
            </div>
            <div className="flex items-center gap-3">
              <Link href={`/admin/tenants/${t.id}/sso`} className="text-xs underline">SSO</Link>
              <Badge variant={t.status === "ACTIVE" ? "success" : "warning"}>{t.status}</Badge>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
