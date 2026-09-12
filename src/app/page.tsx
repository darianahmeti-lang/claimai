import Link from "next/link";
import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FileText, ShieldCheck, Bot, Building2 } from "lucide-react";

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="border-b border-slate-200 bg-gradient-to-b from-white to-slate-50">
          <div className="mx-auto max-w-6xl px-4 py-20 text-center">
            <p className="mb-4 text-sm font-semibold uppercase tracking-wider text-slate-500">ClaimAI</p>
            <h1 className="mx-auto max-w-3xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
              Schadenfälle schneller bearbeiten.
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg text-slate-600">
              B2B-Software für Versicherungsunternehmen: ClaimAI strukturiert eingehende Schadenmeldungen, analysiert
              Unterlagen und unterstützt die Schadenabteilung bei der Prüfung — die Entscheidung trifft immer ein
              Mitarbeiter.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link href="/contact" className={buttonVariants({ size: "lg" })}>
                Demo anfragen
              </Link>
              <Link href="/schaden-melden" className={buttonVariants({ variant: "outline", size: "lg" })}>
                Pilot starten
              </Link>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader>
                <FileText className="h-6 w-6 text-slate-700" />
                <CardTitle>Strukturierte Erfassung</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-600">
                Ein geführter Prozess für Personendaten, Schadenangaben und Dokumente — für Versicherungsnehmer und Sachbearbeiter.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <Bot className="h-6 w-6 text-slate-700" />
                <CardTitle>AI-gestützte Vorprüfung</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-600">
                AI extrahiert Angaben, erkennt fehlende Informationen und erstellt einen Antwortentwurf — als
                Vorschlag, nicht als Entscheidung.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <ShieldCheck className="h-6 w-6 text-slate-700" />
                <CardTitle>Security-first Architektur</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-600">
                Mandantentrennung, Audit-Log, Rollen &amp; Rechte, verschlüsselte Ablage und ein Privacy Center von
                Anfang an mitgedacht.
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <Building2 className="h-6 w-6 text-slate-700" />
                <CardTitle>Für Schadenabteilungen gebaut</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-600">
                Dashboard, Fallansicht, Zuständigkeiten, interne Notizen und Kennzahlen für die tägliche Schadenbearbeitung — nicht nur ein Formular.
              </CardContent>
            </Card>
          </div>
        </section>

        <section className="border-t border-slate-200 bg-slate-50">
          <div className="mx-auto max-w-4xl px-4 py-16 text-center">
            <h2 className="text-2xl font-bold text-slate-900">So funktioniert&apos;s</h2>
            <ol className="mt-8 grid gap-6 text-left sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["1. Melden", "Versicherungsnehmer oder Sachbearbeiter erfasst den Schaden inkl. Dokumenten."],
                ["2. Strukturieren", "ClaimAI extrahiert Angaben und prüft auf Vollständigkeit."],
                ["3. Prüfen", "Ein Sachbearbeiter prüft den AI-Vorschlag und entscheidet."],
                ["4. Kommunizieren", "Rückfragen und Entscheidung gehen dokumentiert an den Versicherungsnehmer."],
              ].map(([title, body]) => (
                <li key={title} className="rounded-lg border border-slate-200 bg-white p-5">
                  <div className="font-semibold text-slate-900">{title}</div>
                  <p className="mt-2 text-sm text-slate-600">{body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
