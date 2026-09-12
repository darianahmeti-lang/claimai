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
            ClaimAI ist B2B-Software für Versicherungsunternehmen. Sie begleitet den gesamten Weg einer
            Schadenmeldung: Erfassung, Dokumenten-Upload, AI-gestützte Vorprüfung, menschliche Entscheidung,
            Regulierung und Kommunikation — in einem gemeinsamen Fall-Datensatz mit vollständigem Audit-Trail.
          </p>
          <h2 className="mt-8 text-xl font-semibold">Für die Schadenabteilung</h2>
          <p>Dashboard mit Kennzahlen, persönliche Fallliste und Filter, Fallansicht mit Übersicht, Dokumenten, AI-Analyse, Kommunikation und Audit-Log. Rollen vom Sachbearbeiter bis zum Auditor.</p>
          <h2 className="mt-8 text-xl font-semibold">Für Versicherungsnehmer</h2>
          <p>Ein geführtes Meldeformular unter der eigenen Adresse des Versicherers, inklusive Dokumenten-Upload — ohne dass der Versicherungsnehmer ein Konto benötigt.</p>
          <h2 className="mt-8 text-xl font-semibold">Für IT &amp; Compliance</h2>
          <p>Mandantentrennung, RBAC, Rate Limiting, Audit-Log, Privacy Center und dokumentierte Sicherheitsarchitektur.</p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
