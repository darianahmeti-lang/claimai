"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export default function TestEmailPage() {
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch("/api/v1/admin/test-email", { method: "POST", body: JSON.stringify({ to }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Fehler");
      toast.success(json.configured ? "Test-E-Mail gesendet." : "E-Mail-Provider ist im Mock-Modus — Nachricht wurde lokal unter .local-outbox/ abgelegt.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Fehler");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md">
      <h1 className="mb-6 text-2xl font-semibold text-slate-900">Test-E-Mail</h1>
      <Card>
        <CardHeader>
          <CardTitle>E-Mail-Versand testen</CardTitle>
          <CardDescription>Nur für Super-Admins sichtbar. Sendet keine echten Kundendaten.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={send}>
            <div>
              <Label htmlFor="to">Empfänger-E-Mail</Label>
              <Input id="to" type="email" required value={to} onChange={(e) => setTo(e.target.value)} placeholder="ihre-adresse@example.com" />
            </div>
            <Button type="submit" disabled={loading}>{loading ? "Wird gesendet…" : "Test-E-Mail senden"}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
