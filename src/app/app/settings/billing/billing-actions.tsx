"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { PLANS } from "@/lib/plans";
import { toast } from "sonner";

const purchasablePlans = PLANS.filter((plan) => plan.priceChf !== null);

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
      {purchasablePlans.map((plan) => (
        <div key={plan.id} className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">
            {plan.name} — CHF {plan.priceChf?.toLocaleString("de-CH")}/Monat
          </h2>
          <ul className="mt-3 space-y-1 text-sm text-slate-600">
            {plan.features.map((feature) => <li key={feature}>• {feature}</li>)}
            <li>Bis zu {plan.limits.claimsPerMonth?.toLocaleString("de-CH")} Schadenfälle pro Monat</li>
            <li>Bis zu {plan.limits.users?.toLocaleString("de-CH")} Benutzer</li>
          </ul>
          <Button className="mt-5 w-full" onClick={() => subscribe(plan.id)} disabled={!enabled || loading !== null}>
            {loading === plan.id ? "Checkout wird geöffnet…" : `${plan.name} abonnieren`}
          </Button>
        </div>
      ))}
    </div>
  );
}
