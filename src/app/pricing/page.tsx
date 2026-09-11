import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PLANS } from "@/lib/plans";
import { buttonVariants } from "@/components/ui/button";
import { Check } from "lucide-react";
import Link from "next/link";

export default function PricingPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-6xl px-4 py-16 text-center">
          <h1 className="text-4xl font-bold text-slate-900">Transparente Preise</h1>
          <p className="mx-auto mt-4 max-w-xl text-slate-600">
            Alle Preise in CHF, monatlich, jederzeit kündbar. Enterprise-Konditionen nach Absprache.
          </p>
        </section>
        <section className="mx-auto grid max-w-6xl gap-6 px-4 pb-20 sm:grid-cols-3">
          {PLANS.map((plan) => (
            <Card key={plan.id} className={plan.id === "professional" ? "border-slate-900 shadow-md" : ""}>
              <CardHeader>
                <CardTitle className="text-lg">{plan.name}</CardTitle>
                <div className="mt-2 text-3xl font-bold text-slate-900">
                  {plan.priceChf != null ? `CHF ${plan.priceChf}` : "Individuell"}
                  {plan.priceChf != null && <span className="text-sm font-normal text-slate-500">/Monat</span>}
                </div>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm text-slate-600">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
                    </li>
                  ))}
                </ul>
                <Link href="/contact" className={buttonVariants({ className: "mt-6 w-full" })}>
                  {plan.priceChf != null ? "Pilot starten" : "Kontakt aufnehmen"}
                </Link>
              </CardContent>
            </Card>
          ))}
        </section>
        <section className="border-t border-slate-200 bg-slate-50">
          <div className="mx-auto max-w-3xl px-4 py-12 text-center text-sm text-slate-500">
            Preise werden erst dann öffentlich als aktive Zahlungsmethode angezeigt, wenn eine echte Stripe-Integration
            für Ihren Mandanten konfiguriert ist. Ohne konfigurierte Zahlungsintegration läuft ein Pilot im
            Demo-Abrechnungsmodus.
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
