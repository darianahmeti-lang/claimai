"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { PLANS } from "@/lib/plans";
import { toast } from "sonner";

export default function BillingPage() {
  const [loading, setLoading] = useState<string | null>(null);

  async function subscribe(planId: string) {
    setLoading(planId);
    try {
      const res = await apiFetch("/api/v1/billing/checkout", { method: "POST", body: JSON.stringify({ planId }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Fehler");
      if (json.mode === "mock") {
        toast.success(`Plan "${planId}" aktiviert (Demo-Abrechnungsmodus — keine echte Zahlung).`);
      } else {
        window.location.href = json.redirectUrl;
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Fehler");
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Abrechnung</h1>
      <p className="text-sm text-slate-500">
        Ohne konfigurierten Stripe-Zugang läuft die Aktivierung im Demo-Abrechnungsmodus — es findet keine echte
        Zahlung statt. Sobald <code>STRIPE_SECRET_KEY</code> und <code>FEATURE_STRIPE=true</code> konfiguriert sind,
        wird ein echter Stripe-Checkout gestartet.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {PLANS.filter((p) => p.priceChf != null).map((plan) => (
          <Card key={plan.id}>
            <CardHeader><CardTitle>{plan.name} — CHF {plan.priceChf}/Monat</CardTitle></CardHeader>
            <CardContent>
              <Button onClick={() => subscribe(plan.id)} disabled={loading === plan.id}>
                {loading === plan.id ? "Wird verarbeitet…" : "Plan wählen"}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
