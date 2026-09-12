import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { ClaimWizard } from "@/components/claim-wizard/claim-wizard";
import { config } from "@/lib/config";

export default async function ReportClaimPage({ searchParams }: { searchParams: Promise<{ tenant?: string }> }) {
  const params = await searchParams;
  const tenantSlug = params.tenant || process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG || "demo-insurance";

  return (
    <>
      <SiteHeader />
      <main className="flex-1 bg-slate-50 py-12">
        <div className="mx-auto max-w-2xl px-4">
          <h1 className="mb-2 text-3xl font-bold text-slate-900">Schaden melden</h1>
          <p className="mb-8 text-slate-600">
            Füllen Sie das Formular aus — es dauert nur wenige Minuten. Sie erhalten sofort eine Schadennummer.
          </p>
          <ClaimWizard tenantSlug={tenantSlug} turnstileSiteKey={config.TURNSTILE_SITE_KEY} />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
