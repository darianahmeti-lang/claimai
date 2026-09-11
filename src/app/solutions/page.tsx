import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";

export default function SolutionsPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <article className="prose prose-slate mx-auto max-w-3xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Lösungen</h1>
          <h2 className="mt-8 text-xl font-semibold">Versicherungen</h2>
          <p>Zentrale Erfassung und Vorprüfung eingehender Schadenmeldungen, mit klaren Regeln für Priorisierung und Eskalation.</p>
          <h2 className="mt-8 text-xl font-semibold">Broker</h2>
          <p>Ein gemeinsamer Arbeitsplatz für die Kommunikation zwischen Kunde, Broker und Versicherung.</p>
          <h2 className="mt-8 text-xl font-semibold">Schadenabteilungen</h2>
          <p>Weniger manuelle Nacherfassung dank strukturierter Formulare und AI-gestützter Dokumentenauswertung.</p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
