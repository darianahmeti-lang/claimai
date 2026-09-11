"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export default function TenantSettingsPage() {
  const [tenant, setTenant] = useState<any>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/v1/tenant/settings").then((r) => r.json()).then((j) => setTenant(j.tenant));
  }, []);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    const form = new FormData(e.currentTarget);
    const res = await apiFetch("/api/v1/tenant/settings", {
      method: "PATCH",
      body: JSON.stringify({
        claimsEmail: form.get("claimsEmail") || null,
        supportEmail: form.get("supportEmail") || null,
      }),
    });
    setSaving(false);
    if (res.ok) toast.success("Einstellungen gespeichert.");
    else toast.error("Speichern fehlgeschlagen.");
  }

  if (!tenant) return <p className="text-sm text-slate-500">Wird geladen…</p>;

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Einstellungen</h1>
      <Card>
        <CardHeader>
          <CardTitle>Organisation</CardTitle>
          <CardDescription>Mandant: {tenant.name} ({tenant.slug})</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={save}>
            <div>
              <Label htmlFor="claimsEmail">Claims-E-Mail-Adresse</Label>
              <Input id="claimsEmail" name="claimsEmail" type="email" defaultValue={tenant.claimsEmail ?? ""} placeholder="claims@ihre-firma.ch" />
              <p className="mt-1 text-xs text-slate-500">Ziel für neue Schadenmeldungen in Produktion. In Entwicklung/Staging wird stattdessen TEST_RECIPIENT verwendet.</p>
            </div>
            <div>
              <Label htmlFor="supportEmail">Support-E-Mail</Label>
              <Input id="supportEmail" name="supportEmail" type="email" defaultValue={tenant.supportEmail ?? ""} />
            </div>
            <Button type="submit" disabled={saving}>{saving ? "Wird gespeichert…" : "Speichern"}</Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Datenregion</CardTitle></CardHeader>
        <CardContent className="text-sm text-slate-600">
          Aktuelle Region: <strong>{tenant.dataRegion}</strong>. Ein Wechsel der Datenregion ist eine sensible Änderung
          und sollte nur nach Rücksprache mit dem Anbieter erfolgen.
        </CardContent>
      </Card>
    </div>
  );
}
