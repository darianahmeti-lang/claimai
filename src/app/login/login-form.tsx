"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";

export function LoginForm({ ssoEnabled, ssoError }: { ssoEnabled: boolean; ssoError: string | null }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(ssoError);
  const [loading, setLoading] = useState(false);

  async function startSso() {
    setError(null);
    if (!email.includes("@")) {
      setError("Bitte geben Sie Ihre geschäftliche E-Mail-Adresse ein.");
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch("/api/v1/auth/sso/start", { method: "POST", body: JSON.stringify({ email }) });
      const json = await res.json().catch(() => null);
      if (!res.ok || typeof json?.redirectUrl !== "string") {
        setError(json?.error?.message ?? "Die Anmeldung über das Firmenkonto konnte nicht gestartet werden.");
        setLoading(false);
        return;
      }
      // Leaves the app for the identity provider; loading stays on.
      window.location.href = json.redirectUrl;
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte erneut versuchen.");
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? "Anmeldung fehlgeschlagen.");
        return;
      }
      if (json.mfaRequired) {
        router.push("/mfa");
        return;
      }
      router.push("/app/dashboard");
      router.refresh();
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte erneut versuchen.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Link href="/" className="mb-2 text-lg font-bold">ClaimAI</Link>
          <CardTitle>Anmelden</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div>
              <Label htmlFor="email">E-Mail</Label>
              <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </div>
            <div>
              <Label htmlFor="password">Passwort</Label>
              <Input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Wird geprüft…" : "Anmelden"}
            </Button>
          </form>
          {ssoEnabled && (
            <div className="mt-4 border-t border-slate-200 pt-4">
              <Button type="button" variant="outline" className="w-full" disabled={loading} onClick={startSso}>
                Mit Firmenkonto anmelden
              </Button>
              <p className="mt-2 text-xs text-slate-500">
                Für Unternehmen mit eingerichtetem Single Sign-on. Geben Sie oben Ihre geschäftliche E-Mail-Adresse ein.
              </p>
            </div>
          )}
          <div className="mt-4 flex justify-between text-sm text-slate-500">
            <Link href="/forgot-password" className="underline">Passwort vergessen?</Link>
            <Link href="/register" className="underline">Konto erstellen</Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
