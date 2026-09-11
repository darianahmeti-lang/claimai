"use client";

import { Suspense, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";

function MfaForm() {
  const router = useRouter();
  // The account being confirmed comes from the signed challenge cookie the
  // login step set, never from the URL.
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/v1/auth/mfa/verify", { method: "POST", body: JSON.stringify({ code }) });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? "Code ungültig.");
        return;
      }
      router.push("/app/dashboard");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Zwei-Faktor-Authentifizierung</CardTitle>
        <CardDescription>Geben Sie den Code aus Ihrer Authenticator-App ein.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={onSubmit}>
          <div>
            <Label htmlFor="code">Code</Label>
            <Input id="code" inputMode="numeric" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button type="submit" className="w-full" disabled={loading}>{loading ? "Wird geprüft…" : "Bestätigen"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function MfaPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Suspense>
        <MfaForm />
      </Suspense>
    </main>
  );
}
