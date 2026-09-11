import { requireTenantContext } from "@/server/tenant-context";
import { getDashboardKpis } from "@/services/dashboard-service";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardCharts } from "@/components/dashboard/charts";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default async function DashboardPage() {
  const ctx = await requireTenantContext();
  const data = await getDashboardKpis(ctx.tenant.id);

  const kpiItems = [
    { label: "Offene Fälle", value: data.kpis.openClaims },
    { label: "Neu (7 Tage)", value: data.kpis.newLast7Days },
    { label: "AI-Prüfung", value: data.kpis.aiReview },
    { label: "Manuelle Prüfung", value: data.kpis.manualReview },
    { label: "Abgeschlossen", value: data.kpis.closed },
    { label: "Ø Bearbeitungszeit", value: data.kpis.avgProcessingHours ? `${data.kpis.avgProcessingHours.toFixed(1)}h` : "—" },
  ];

  if (data.kpis.totalClaims === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center py-24 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Noch keine Schadenfälle.</h1>
        <p className="mt-2 max-w-sm text-slate-600">Sobald Fälle gemeldet werden, sehen Sie hier Kennzahlen und Trends.</p>
        <Link href="/schaden-melden" className={buttonVariants({ className: "mt-6" })}>Ersten Schadenfall erstellen</Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Dashboard</h1>
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {kpiItems.map((k) => (
          <Card key={k.label}>
            <CardHeader className="pb-1">
              <CardTitle className="text-xs font-medium text-slate-500">{k.label}</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold text-slate-900">{k.value}</CardContent>
          </Card>
        ))}
      </div>
      <DashboardCharts claimsPerDay={data.claimsPerDay} byStatus={data.byStatus} byType={data.byType} />
    </div>
  );
}
