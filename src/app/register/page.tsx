"use client";

import { useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";

export default function RegisterPage() {
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", password: "", tenantName: "" });
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/v1/auth/register", { method: "POST", body: JSON.stringify(form) });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? "Registrierung fehlgeschlagen.");
        return;
      }
      setDone(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <Link href="/" className="mb-2 text-lg font-bold">ClaimAI</Link>
          <CardTitle>Konto erstellen</CardTitle>
          <CardDescription>Erstellen Sie Ihre Organisation und werden Sie Tenant-Admin.</CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <p className="text-sm text-emerald-700">
              Falls die E-Mail-Adresse gültig ist, wurde eine Bestätigungs-E-Mail versendet. Bitte prüfen Sie Ihren Posteingang
              (im Demo-Modus: <code>.local-outbox/</code>).
            </p>
          ) : (
            <form className="space-y-4" onSubmit={onSubmit}>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="firstName">Vorname</Label>
                  <Input id="firstName" required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="lastName">Nachname</Label>
                  <Input id="lastName" required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
                </div>
              </div>
              <div>
                <Label htmlFor="tenantName">Unternehmen</Label>
                <Input id="tenantName" required value={form.tenantName} onChange={(e) => setForm({ ...form, tenantName: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="email">E-Mail</Label>
                <Input id="email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="password">Passwort (min. 12 Zeichen)</Label>
                <Input id="password" type="password" required minLength={12} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button type="submit" className="w-full" disabled={loading}>{loading ? "Wird erstellt…" : "Konto erstellen"}</Button>
            </form>
          )}
          <p className="mt-4 text-center text-sm text-slate-500">
            Bereits ein Konto? <Link href="/login" className="underline">Anmelden</Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
