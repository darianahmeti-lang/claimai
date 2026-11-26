import { requireTenantContext } from "@/server/tenant-context";
import { getDashboardKpis } from "@/services/dashboard-service";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardCharts } from "@/components/dashboard/charts";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";

export default async function DashboardPage() {
  const ctx = await requireTenantContext();
  // The figures describe the insurer's whole book; a policyholder sees their own claims instead.
  if (ctx.membership.role === "CUSTOMER") redirect("/app/claims");
  const data = await getDashboardKpis(ctx.tenant.id, ctx.session.userId);

  const kpiItems: { label: string; value: string | number; href?: string }[] = [
    { label: "Meine Fälle", value: data.kpis.assignedToMe ?? 0, href: "/app/claims?mine=1&open=1" },
    { label: "Offene Fälle", value: data.kpis.openClaims, href: "/app/claims?open=1" },
    { label: "Info benötigt", value: data.kpis.needsInformation, href: "/app/claims?status=NEEDS_INFORMATION" },
    { label: "AI-Prüfung", value: data.kpis.aiReview, href: "/app/claims?status=AI_REVIEW" },
    { label: "Manuelle Prüfung", value: data.kpis.manualReview, href: "/app/claims?status=MANUAL_REVIEW" },
    { label: `Überfällig (>${data.overdueAfterDays}T)`, value: data.kpis.overdue },
    { label: "Neu (7 Tage)", value: data.kpis.newLast7Days },
    { label: "Abgeschlossen", value: data.kpis.closed },
    { label: "Ø Bearbeitungszeit", value: data.kpis.avgProcessingHours ? `${data.kpis.avgProcessingHours.toFixed(1)}h` : "—" },
  ];

  const money = (cents: number, currency: string) =>
    new Intl.NumberFormat("de-CH", { style: "currency", currency, maximumFractionDigits: 0 }).format(cents / 100);

  if (data.kpis.totalClaims === 0) {
    // Only roles that may record a claim get the button (same roles as the "Fall erfassen" page).
    const canCreate = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"].includes(ctx.membership.role);
    return (
      <div className="flex h-full flex-col items-center justify-center py-24 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Noch keine Schadenfälle.</h1>
        <p className="mt-2 max-w-sm text-slate-600">Sobald Fälle gemeldet werden, sehen Sie hier Kennzahlen und Trends.</p>
        {canCreate && <Link href="/app/claims/new" className={buttonVariants({ className: "mt-6" })}>Ersten Schadenfall erfassen</Link>}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Dashboard</h1>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-6">
        {kpiItems.map((k) => {
          const card = (
            <Card key={k.label} className={k.href ? "transition hover:border-slate-400" : undefined}>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-slate-500">{k.label}</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-slate-900">{k.value}</CardContent>
            </Card>
          );
          return k.href ? (
            <Link key={k.label} href={k.href} className="rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
              {card}
            </Link>
          ) : (
            card
          );
        })}
      </div>

      {data.amountsByCurrency.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-3">
          {data.amountsByCurrency.map((a) => (
            <Card key={a.currency} className="sm:col-span-3">
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-slate-500">
                  Schadenvolumen {a.currency} · {a.claimsWithAmount} Fälle mit Betragsangabe
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-8 text-sm">
                <div>
                  <span className="block text-xs text-slate-500">Gemeldet</span>
                  <span className="text-xl font-bold text-slate-900">{money(a.reportedCents, a.currency)}</span>
                </div>
                <div>
                  <span className="block text-xs text-slate-500">Reserve</span>
                  <span className="text-xl font-bold text-slate-900">{money(a.reserveCents, a.currency)}</span>
                </div>
                <div>
                  <span className="block text-xs text-slate-500">Genehmigt</span>
                  <span className="text-xl font-bold text-slate-900">{money(a.approvedCents, a.currency)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <DashboardCharts claimsPerDay={data.claimsPerDay} byStatus={data.byStatus} byType={data.byType} />
    </div>
  );
}
