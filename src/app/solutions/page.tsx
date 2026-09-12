import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";

export default function SolutionsPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <article className="prose prose-slate mx-auto max-w-3xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Lösungen</h1>
          <h2 className="mt-8 text-xl font-semibold">Versicherungsunternehmen</h2>
          <p>Zentrale Erfassung und Vorprüfung eingehender Schadenmeldungen, mit klaren Regeln für Priorisierung und Eskalation. Jeder Versicherer arbeitet in einem streng getrennten eigenen Mandanten.</p>
          <h2 className="mt-8 text-xl font-semibold">Schaden- und Claims-Abteilungen</h2>
          <p>Ein gemeinsamer Arbeitsplatz für Sachbearbeitung, Prüfung und Entscheidung — mit Zuständigkeiten, internen Notizen und nachvollziehbarer Historie je Fall.</p>
          <h2 className="mt-8 text-xl font-semibold">Weniger Nacherfassung</h2>
          <p>Strukturierte Formulare und AI-gestützte Dokumentenauswertung reduzieren die manuelle Erfassung, bevor ein Fall auf dem Tisch der Sachbearbeitung landet.</p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
