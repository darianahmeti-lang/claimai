"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { CLAIM_TYPES } from "@/domain/claim-input";
import { toast } from "sonner";

export default function NewClaimPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const amount = form.get("amount");
    try {
      const res = await apiFetch("/api/v1/claims", {
        method: "POST",
        body: JSON.stringify({
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          email: form.get("email"),
          phone: form.get("phone") || undefined,
          policyNumber: form.get("policyNumber") || undefined,
          claimType: form.get("claimType"),
          incidentDate: form.get("incidentDate"),
          location: form.get("location") || undefined,
          amountCents: amount ? Math.round(Number(amount) * 100) : null,
          description: form.get("description"),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Fehler beim Erstellen.");
      toast.success(`Fall ${json.claim.claimNumber} erstellt.`);
      router.push(`/app/claims/${json.claim.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold text-slate-900">Fall erfassen</h1>
      <Card>
        <CardHeader><CardTitle>Neuer Schadenfall (z. B. telefonisch gemeldet)</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={onSubmit}>
            <div><Label htmlFor="firstName">Vorname</Label><Input id="firstName" name="firstName" required /></div>
            <div><Label htmlFor="lastName">Nachname</Label><Input id="lastName" name="lastName" required /></div>
            <div><Label htmlFor="email">E-Mail</Label><Input id="email" name="email" type="email" required /></div>
            <div><Label htmlFor="phone">Telefon</Label><Input id="phone" name="phone" /></div>
            <div><Label htmlFor="policyNumber">Policennummer</Label><Input id="policyNumber" name="policyNumber" /></div>
            <div>
              <Label htmlFor="claimType">Schadentyp</Label>
              <Select id="claimType" name="claimType" required defaultValue="">
                <option value="" disabled>Bitte wählen…</option>
                {CLAIM_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </div>
            <div><Label htmlFor="incidentDate">Schadendatum</Label><Input id="incidentDate" name="incidentDate" type="date" required /></div>
            <div><Label htmlFor="location">Ort</Label><Input id="location" name="location" /></div>
            <div><Label htmlFor="amount">Betrag (CHF)</Label><Input id="amount" name="amount" type="number" step="0.05" min={0} /></div>
            <div className="sm:col-span-2"><Label htmlFor="description">Beschreibung</Label><Textarea id="description" name="description" required rows={4} /></div>
            {error && <p className="text-sm text-red-600 sm:col-span-2">{error}</p>}
            <Button type="submit" disabled={loading} className="sm:col-span-2">{loading ? "Wird erstellt…" : "Fall erstellen"}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
