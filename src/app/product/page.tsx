import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";

export default function ProductPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <article className="prose prose-slate mx-auto max-w-3xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Produkt</h1>
          <p>
            ClaimAI begleitet den gesamten Weg einer Schadenmeldung: Erfassung, Dokumenten-Upload, AI-gestützte
            Vorprüfung, menschliche Entscheidung und Kommunikation — in einem gemeinsamen Fall-Datensatz mit
            vollständigem Audit-Trail.
          </p>
          <h2 className="mt-8 text-xl font-semibold">Für Claims-Teams</h2>
          <p>Dashboard mit KPIs, Fallliste mit Filtern, Fallansicht mit Tabs für Übersicht, Dokumente, AI-Analyse, Kommunikation und Audit-Log.</p>
          <h2 className="mt-8 text-xl font-semibold">Für Kunden</h2>
          <p>Ein geführtes Formular zur Schadenmeldung sowie ein optionales Kundenportal zur Statusverfolgung.</p>
          <h2 className="mt-8 text-xl font-semibold">Für IT &amp; Compliance</h2>
          <p>Mandantentrennung, RBAC, Rate Limiting, Audit-Log, Privacy Center und dokumentierte Sicherheitsarchitektur.</p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
