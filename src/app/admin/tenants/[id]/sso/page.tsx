"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

interface Connection {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  hasClientSecret: boolean;
  emailDomains: string[];
  enforceSso: boolean;
  autoProvision: boolean;
  defaultRole: string;
}

interface Loaded {
  tenant: { id: string; name: string; slug: string };
  connection: Connection | null;
  redirectUri: string;
  featureEnabled: boolean;
  provisionableRoles: string[];
}

const ROLE_LABEL: Record<string, string> = {
  VIEWER: "Leser",
  AUDITOR: "Auditor",
  CLAIMS_AGENT: "Sachbearbeiter",
  MANAGER: "Manager",
};

export default function TenantSsoPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Loaded | null>(null);
  const [form, setForm] = useState({
    enabled: false,
    issuerUrl: "",
    clientId: "",
    clientSecret: "",
    emailDomains: "",
    enforceSso: false,
    autoProvision: false,
    defaultRole: "VIEWER",
  });
  const [saving, setSaving] = useState(false);

  function fetchConnection(): Promise<Loaded> {
    return fetch(`/api/v1/admin/tenants/${id}/sso`).then((res) => res.json() as Promise<Loaded>);
  }

  async function load() {
    apply(await fetchConnection());
  }

  function apply(j: Loaded) {
    setData(j);
    if (j.connection) {
      setForm({
        enabled: j.connection.enabled,
        issuerUrl: j.connection.issuerUrl,
        clientId: j.connection.clientId,
        clientSecret: "",
        emailDomains: j.connection.emailDomains.join(", "),
        enforceSso: j.connection.enforceSso,
        autoProvision: j.connection.autoProvision,
        defaultRole: j.connection.defaultRole,
      });
    }
  }
  useEffect(() => {
    let cancelled = false;
    fetchConnection().then((j) => {
      if (!cancelled) apply(j);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch(`/api/v1/admin/tenants/${id}/sso`, {
        method: "PUT",
        body: JSON.stringify({
          ...form,
          clientSecret: form.clientSecret || undefined,
          emailDomains: form.emailDomains.split(/[\s,;]+/).filter(Boolean),
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(j?.error?.message ?? "Speichern fehlgeschlagen.");
        return;
      }
      toast.success("SSO-Verbindung gespeichert.");
      load();
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm("SSO-Verbindung dieses Mandanten löschen?")) return;
    const res = await apiFetch(`/api/v1/admin/tenants/${id}/sso`, { method: "DELETE" });
    if (res.ok) {
      toast.success("SSO-Verbindung gelöscht.");
      setForm({ enabled: false, issuerUrl: "", clientId: "", clientSecret: "", emailDomains: "", enforceSso: false, autoProvision: false, defaultRole: "VIEWER" });
      load();
    } else {
      toast.error("Löschen fehlgeschlagen.");
    }
  }

  if (!data) return <p className="text-sm text-slate-500">Wird geladen…</p>;

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/admin/tenants" className="text-sm text-slate-500 underline">Zurück zu den Mandanten</Link>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900">Single Sign-on · {data.tenant.name}</h1>
      </div>

      {!data.featureEnabled && (
        <p className="rounded-md bg-amber-50 p-4 text-sm text-amber-800">
          SSO ist in dieser Umgebung ausgeschaltet (<code>FEATURE_SSO</code>). Die Verbindung kann gespeichert werden, die
          Anmeldung über das Firmenkonto steht aber erst zur Verfügung, wenn das Feature aktiviert ist.
        </p>
      )}

      <Card>
        <CardHeader><CardTitle>Angaben für den Identity-Provider des Kunden</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>Redirect-URI (beim Kunden als Antwort-URL der App-Registrierung eintragen):</p>
          <code data-testid="sso-redirect-uri" className="block rounded bg-slate-100 p-2">{data.redirectUri}</code>
          <p className="text-slate-500">Benötigte Scopes: <code>openid email profile</code>. Ablauf: Authorization Code mit PKCE.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Verbindung</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={save}>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} />
              Aktiv
            </label>
            <div>
              <Label htmlFor="issuerUrl">Issuer-URL</Label>
              <Input id="issuerUrl" required value={form.issuerUrl} onChange={(e) => set("issuerUrl", e.target.value)} placeholder="https://login.microsoftonline.com/<tenant-id>/v2.0" />
            </div>
            <div>
              <Label htmlFor="clientId">Client-ID</Label>
              <Input id="clientId" required value={form.clientId} onChange={(e) => set("clientId", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="clientSecret">Client-Secret</Label>
              <Input
                id="clientSecret"
                type="password"
                autoComplete="off"
                value={form.clientSecret}
                onChange={(e) => set("clientSecret", e.target.value)}
                placeholder={data.connection?.hasClientSecret ? "gespeichert – leer lassen, um es beizubehalten" : ""}
              />
            </div>
            <div>
              <Label htmlFor="emailDomains">E-Mail-Domains</Label>
              <Input id="emailDomains" required value={form.emailDomains} onChange={(e) => set("emailDomains", e.target.value)} placeholder="versicherung.ch, versicherung.com" />
              <p className="mt-1 text-xs text-slate-500">
                Nur Adressen dieser Domains darf der Identity-Provider anmelden. Weisen Sie eine Domain erst zu, wenn geprüft
                ist, dass sie dem Kunden gehört.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.enforceSso} onChange={(e) => set("enforceSso", e.target.checked)} />
              Anmeldung mit Passwort für diese Domains sperren
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.autoProvision} onChange={(e) => set("autoProvision", e.target.checked)} />
              Konten bei der ersten Anmeldung automatisch anlegen
            </label>
            <div>
              <Label htmlFor="defaultRole">Rolle für automatisch angelegte Konten</Label>
              <select
                id="defaultRole"
                className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm"
                value={form.defaultRole}
                onChange={(e) => set("defaultRole", e.target.value)}
              >
                {data.provisionableRoles.map((r) => (
                  <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>
                ))}
              </select>
            </div>
            <div className="flex gap-3">
              <Button type="submit" disabled={saving}>{saving ? "Wird geprüft…" : "Speichern"}</Button>
              {data.connection && (
                <Button type="button" variant="destructive" onClick={remove}>Verbindung löschen</Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
