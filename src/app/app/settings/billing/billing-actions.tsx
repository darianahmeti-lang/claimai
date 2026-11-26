"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export function BillingActions({ enabled }: { enabled: boolean }) {
  const [loading, setLoading] = useState<string | null>(null);

  async function subscribe(planId: string) {
    setLoading(planId);
    try {
      const res = await apiFetch("/api/v1/billing/checkout", {
        method: "POST",
        body: JSON.stringify({ planId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Checkout konnte nicht gestartet werden.");
      if (typeof json.redirectUrl !== "string" || json.mode !== "stripe") {
        throw new Error("Der Zahlungsanbieter hat keine gültige Checkout-Sitzung zurückgegeben.");
      }
      window.location.href = json.redirectUrl;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Fehler beim Starten des Checkouts.");
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Starter — CHF 499/Monat</h2>
        <p className="mt-2 text-sm text-slate-600">Für kleinere Schadenabteilungen mit bis zu 100 Schadenfällen pro Monat.</p>
        <Button className="mt-5 w-full" onClick={() => subscribe("starter")} disabled={!enabled || loading !== null}>
          {loading === "starter" ? "Checkout wird geöffnet…" : "Starter abonnieren"}
        </Button>
      </div>
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Professional — CHF 1&apos;499/Monat</h2>
        <p className="mt-2 text-sm text-slate-600">Für wachsende Teams mit erweiterten Integrationen und bis zu 1&apos;000 Schadenfällen pro Monat.</p>
        <Button className="mt-5 w-full" onClick={() => subscribe("professional")} disabled={!enabled || loading !== null}>
          {loading === "professional" ? "Checkout wird geöffnet…" : "Professional abonnieren"}
        </Button>
      </div>
    </div>
  );
}
