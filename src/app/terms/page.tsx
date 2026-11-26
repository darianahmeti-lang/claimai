import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { LegalEntityMissingNotice } from "@/components/marketing/legal-entity";
import { getLegalEntity } from "@/lib/legal-entity";

export default function TermsPage() {
  const entity = getLegalEntity();

  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <article className="prose prose-slate mx-auto max-w-3xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Allgemeine Geschäftsbedingungen (Vorlage)</h1>
          <p className="mt-2 rounded-md bg-amber-50 p-4 text-sm text-amber-800">
            Vorlage — juristische Prüfung erforderlich, bevor diese AGB rechtsverbindlich verwendet werden.
          </p>
          {!entity && <LegalEntityMissingNotice />}
          <h2 className="mt-8 text-xl font-semibold">1. Vertragsgegenstand</h2>
          <p>
            {entity?.name ?? "Der Anbieter"} stellt dem Kunden die Software-as-a-Service-Lösung „ClaimAI&rdquo;
            gemäss der jeweils gebuchten Abonnementstufe zur Verfügung.
          </p>
          <h2 className="mt-8 text-xl font-semibold">2. Laufzeit &amp; Kündigung</h2>
          <p>Monatliche Abrechnung, jederzeit kündbar zum Ende der laufenden Abrechnungsperiode.</p>
          <h2 className="mt-8 text-xl font-semibold">3. Haftung &amp; AI-Vorbehalt</h2>
          <p>
            AI-generierte Vorschläge stellen keine rechtsverbindliche Entscheidung dar. Der Kunde bleibt für die
            endgültige Beurteilung und Entscheidung jeder Schadenmeldung verantwortlich.
          </p>
          <h2 className="mt-8 text-xl font-semibold">4. Datenschutz</h2>
          <p>Es gilt ergänzend die Datenschutzerklärung sowie — für Unternehmenskunden — eine separate Auftragsbearbeitungsvereinbarung (DPA).</p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
