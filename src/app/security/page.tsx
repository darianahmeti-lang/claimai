import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const SECTIONS = [
  {
    title: "Verschlüsselung",
    body: "Daten werden während der Übertragung mit TLS 1.2+ (bevorzugt TLS 1.3) verschlüsselt. Passwörter werden mit Argon2id gehasht, nie im Klartext gespeichert. Dokumente liegen in privaten Object-Storage-Buckets.",
  },
  {
    title: "Zugriffskontrolle",
    body: "Rollenbasierte Zugriffskontrolle (RBAC) mit serverseitiger Autorisierung auf jedem API-Endpunkt. tenantId, userId und Rolle werden nie aus Client-Eingaben übernommen, sondern serverseitig aus der Session abgeleitet.",
  },
  {
    title: "Mandantentrennung",
    body: "Jeder Datensatz ist einem Mandanten zugeordnet. Jede Abfrage wird serverseitig nach Mandant gefiltert — Defense in Depth statt reiner Frontend-Filterung.",
  },
  {
    title: "Audit-Log",
    body: "Sicherheitsrelevante Aktionen (Login, Statusänderungen, Dokumentenzugriffe, AI-Entscheidungen, Datenexporte) werden unveränderlich protokolliert.",
  },
  {
    title: "Backups & Wiederherstellung",
    body: "Regelmässige, verschlüsselte Backups mit dokumentiertem Restore-Verfahren. Ziel-RPO/RTO werden pro Umgebung konfiguriert (siehe docs/BACKUP_AND_DR.md).",
  },
  {
    title: "Monitoring & Incident Response",
    body: "Health-Checks, strukturierte Logs und ein Security-Incident-Modul für die interne Nachverfolgung. Ein dokumentierter Incident-Response-Prozess bereitet auf Vorfälle vor (siehe docs/INCIDENT_RESPONSE.md).",
  },
  {
    title: "Sichere Entwicklung",
    body: "TypeScript im strict mode, Zod-Validierung an allen Grenzen, automatisierte Tests für Autorisierung und Mandantentrennung, Abhängigkeits- und Secret-Scanning in der CI-Pipeline.",
  },
  {
    title: "Datenresidenz",
    body: "Mandanten können eine bevorzugte Datenregion (Schweiz/EU) konfigurieren. Wo ein AI- oder E-Mail-Anbieter Daten ausserhalb der Schweiz verarbeitet, wird dies im Admin-Bereich transparent gemacht.",
  },
];

export default function SecurityPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-4xl px-4 py-16">
          <h1 className="text-4xl font-bold text-slate-900">Sicherheit bei ClaimAI</h1>
          <p className="mt-4 text-slate-600">
            ClaimAI verfolgt einen Security-first-Ansatz. Wir behaupten keine Zertifizierungen, die wir nicht
            tatsächlich erworben haben: ClaimAI ist aktuell <strong>nicht</strong> ISO 27001- oder SOC 2-zertifiziert.
            Die folgenden Kontrollen beschreiben die technische Architektur, nicht eine rechtliche Zusicherung.
          </p>
        </section>
        <section className="mx-auto grid max-w-4xl gap-4 px-4 pb-16">
          {SECTIONS.map((s) => (
            <Card key={s.title}>
              <CardHeader>
                <CardTitle>{s.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-600">{s.body}</CardContent>
            </Card>
          ))}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
