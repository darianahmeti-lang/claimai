import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { LegalEntityLine, LegalEntityMissingNotice } from "@/components/marketing/legal-entity";
import { getLegalEntity } from "@/lib/legal-entity";

export default function PrivacyPage() {
  const entity = getLegalEntity();

  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <article className="prose prose-slate mx-auto max-w-3xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Datenschutzerklärung (Vorlage)</h1>
          <p className="mt-2 rounded-md bg-amber-50 p-4 text-sm text-amber-800">
            Dies ist eine Vorlage und keine rechtsverbindliche Datenschutzerklärung. Sie muss vor produktivem Einsatz
            juristisch geprüft werden.
          </p>
          <h2 className="mt-8 text-xl font-semibold">1. Verantwortliche Stelle</h2>
          {entity ? (
            <p>
              <LegalEntityLine entity={entity} />.
            </p>
          ) : (
            <LegalEntityMissingNotice />
          )}
          <h2 className="mt-8 text-xl font-semibold">2. Zweck der Bearbeitung</h2>
          <p>
            ClaimAI verarbeitet Personendaten zur Erfassung, Strukturierung und Vorprüfung von Schadenmeldungen im
            Auftrag des jeweiligen Mandanten (z. B. einer Versicherung oder eines Brokers).
          </p>
          <h2 className="mt-8 text-xl font-semibold">3. Kategorien von Daten</h2>
          <p>Kontaktdaten, Policendaten, Schadenangaben, hochgeladene Dokumente, Kommunikationsverlauf.</p>
          <h2 className="mt-8 text-xl font-semibold">4. AI-Verarbeitung</h2>
          <p>
            AI-Unterstützung wird verwendet, um Angaben zu strukturieren und die Bearbeitung vorzubereiten. Die
            endgültige Entscheidung trifft immer ein Mensch. Dokumentinhalte werden nicht standardmässig zum Training
            allgemeiner AI-Modelle verwendet.
          </p>
          <h2 className="mt-8 text-xl font-semibold">5. Ihre Rechte</h2>
          <p>
            Sie können über das Privacy Center in Ihrem Konto eine Kopie Ihrer Daten anfordern oder deren Löschung
            beantragen, soweit keine gesetzliche oder vertragliche Aufbewahrungspflicht entgegensteht.
          </p>
          <h2 className="mt-8 text-xl font-semibold">6. Auftragsbearbeiter &amp; Drittländer</h2>
          <p>
            Eine Liste der Subprozessoren (Cloud-, AI- und E-Mail-Anbieter) inkl. Verarbeitungsort erhalten Sie auf
            Anfrage
            {entity ? (
              <>
                {" "}
                unter{" "}
                <a href={`mailto:${entity.email}`} className="underline">
                  {entity.email}
                </a>
              </>
            ) : null}
            .
          </p>
          <p className="mt-8 text-sm text-slate-500">
            ClaimAI ist mit Datenschutz- und Security-Kontrollen konzipiert, die die Umsetzung der Anforderungen des
            revidierten Schweizer Datenschutzgesetzes (DSG) unterstützen. Der Kunde bleibt für seine eigenen
            datenschutzrechtlichen Pflichten verantwortlich.
          </p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
