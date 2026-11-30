# ClaimAI – Projektfortschritt (Master-Auftrag Phase 1–9)

Diese Datei hält fest, wo die Arbeit steht, damit sie nach einer
Unterbrechung ohne Wiederholung fortgesetzt werden kann. Nur tatsächlich
ausgeführte Prüfungen werden eingetragen.

## Status der Phasen

| Phase | Inhalt | Branch / PR | Status |
|---|---|---|---|
| 1 | Bestandsaufnahme, Claude-Code-Workflow | PR #19 | gemergt (`a5ae347`) |
| 2 | Security-Audit, 12 Befunde | `claude/phase2-security`, PR #20 | gemergt (`e3393aa`), CI 6/6 grün auf `dc6f50a` |
| 3 | Funktionalität: Rückfragen, Deaktivierung, API-Key-Ablauf, Dokumentvorschau | `claude/phase3-claimant-requests`, PR #21 | gemergt (`6fee365`), CI 6/6 grün auf `ef92db2` |
| 4 | UI/UX | `claude/phase4-ui`, PR #22 | gemergt (`7344b2a`), CI 6/6 grün auf `aa679fd` |
| 5 | Testabdeckung, Mutationstests, Testmatrix | `claude/phase5-tests`, PR #23 | gemergt (`9d1fb6a`), CI 6/6 grün, Mutationstests in CI 31/31 |
| 6 | Datenschutz/Compliance-Dokumentation | `claude/phase6-7-privacy-ops`, PR #24 | gemergt (`0453f03`), CI 6/6 grün auf `884eb12` |
| 7 | Produktionsvorbereitung | `claude/phase6-7-privacy-ops`, PR #24 | gemergt (`0453f03`), kein Deployment |
| 8 | Verkaufsunterlagen, Demo | `claude/phase8-sales`, PR #25 | gemergt (`599910c`), CI 6/6 grün auf `230d187` |
| 9 | Gesamtprüfung, Abschlussbericht | `claude/phase9-final`, PR offen | Prüfungen abgeschlossen; Merge nach grüner CI |

## Fortsetzung

Aktueller Arbeitsbranch: `claude/phase9-final` (von `main` nach Phase 8, `599910c`).
Abschlussbericht: `docs/FINAL_ASSESSMENT.md`.

Phase 9 – Stand: Webhook-Integrationstest mit eigenem Warteschlangen-Präfix je Testdatei
(`src/test/setup-queues.ts`, `QUEUE_PREFIX=test-<pid>-<zufall>`); Bereinigung nur der eigenen
Schlüssel (`removeQueueKeys`, verweigert Nicht-Test-Präfixe). Neue Tests: deaktivierte
Webhooks (nicht zugestellt, als fehlgeschlagen mit Grund; Test/erneut senden → 409),
Retries (gleiche Zustell-ID und Nutzlast), Zugriffe anderer Mandanten, Secret nie in
Webhook-Objekt, Liste, Audit oder Zustellung. Abschlussreview aller Routen: F1 Export-Allow-List
und Mandant, F2 Mitarbeiterdaten in Nachrichten, F3 Konto-Erkennung beim Login, F4 globaler
Schadennummern-Zähler – behoben; Zuweisung gelöschter Fälle abgelehnt. `/code-review` 9 Befunde
(8 behoben, 1 begründet belassen), `/security-review` ohne Befund ≥ 8. Lokal: Unit+Integration
586/586 (61 Dateien), Mutationen 61/61, E2E 120/120 (frischer Server), Produktions-Build-E2E 52/52,
12 Migrationen ohne Abweichung, `npm audit` 0, Typecheck ok, Lint 0 Fehler. Keine
`test-*`-Schlüssel in Redis zurückgeblieben. Offen: PR-CI, Merge. Danach keine weitere Phase.

Phase 8 – Stand: Demo-Szenario `npm run demo:scenario` (eigener Mandant, 5 synthetische
Fälle durch die echte Verarbeitung mit Mock-KI, menschliche Schritte: übernehmen,
widersprechen, Rückfrage, Genehmigung durch Managerin); Entscheid zur KI-Analyse als
Service (`ai-decision-service.ts`, Route unverändert im Verhalten); `docs/sales/`
(Produkt, Demo mit echten Mock-Ausgaben, Architektur/Sicherheit, Geschäft/Pilot);
`QUEUE_PREFIX` für getrennte Warteschlangen. `/code-review` 8 Befunde behoben, `/security-review`
ohne Befund ≥ 8 (ein Kandidat gehärtet, `DEMO2`). Lokal: Unit+Integration 566/566 (59 Dateien),
Mutationen 54/54, E2E 118/118, Produktions-Build-E2E 45/45, Typecheck ok, Lint 0 Fehler.
PR #25, CI 6/6 grün auf `230d187`, gemergt (`599910c`).

Phase 6/7 – Stand: Löschkonzept technisch vervollständigt (S16), Maskierung (S17),
Produktions-Gate erweitert (S18); `docs/privacy/DATENSCHUTZ.md` (umgesetzt vs. extern),
`docs/PRODUCTION_READINESS.md` (Review, Restrisiken, Go-Live-Checkliste B/E). Kein Deployment.
`/code-review` (10 Befunde) und Sicherheitsreview (S19–S25: S3-Lifecycle, Untergrenze der
Fristen 365 Tage, Platzhalter-Adressen, Policen-Übergabe, Maskierung im Worker, Audit ohne
Mandant, Wettlauf bei Löschanträgen) behoben. Lokal: Unit+Integration 551/551 (57 Dateien),
Mutationen 50/50, Typecheck ok, Lint 0 Fehler. Ein E2E-Lauf gegen einen seit Stunden laufenden
Dev-Server (viele Hot-Reloads, Seiten luden während der Tests ständig neu) ergab 22 Fehler;
dieselben Specs mit frisch gestartetem Server 27/27 grün, CI auf `15ed429` grün.
Danach E2E 118/118 (frischer Server), Produktions-Build-E2E 44/44. PR #24, CI 6/6 grün auf
`884eb12`, gemergt (`0453f03`).

Phase 5 – Stand: Abdeckung Unit+Integration 58.6 % → 62.5 % Zeilen; Tests 433 → 516 (53 Dateien);
`tenant-context`, `claim-authz`, `privacy-service`, `message-service`, `rules-service` 100 %.
Neue Befunde S13 (SSRF über getarnte IPv6), S14 (ClamAV nicht fail-closed), S15 (letzter
Admin löscht eigenes Konto; Wettlauf beim Admin-Schutz) behoben, siehe `docs/SECURITY_AUDIT.md`.
Mutationstests `npm run test:mutation`: 31 von 31 erkannt (auch in CI); Sperre gegen
Wettlauf zusätzlich manuell geprüft (ohne Sperre 3 von 3 Läufen rot). E2E 118/118,
Produktions-Build-E2E 44/44, Typecheck ok, Lint 0 Fehler. `/code-review` 9 Befunde behoben.
Testmatrix `docs/TEST_MATRIX.md`. PR #23 gemergt (`9d1fb6a`).

Phase 4 – Befund (Screenshots Desktop 1440 px und Mobil 390 px) und Umsetzung:
- Mobil keine Navigation, Seiten liefen seitlich über → Menü mit `<dialog>`, `min-w-0`; E2E prüft 0 px Überlauf
- Interne Codes sichtbar (Rolle, Priorität, KI-/E-Mail-Status, Regeln als JSON) → `src/domain/labels.ts`, `describeRule`
- Fallliste nur Seite 1 erreichbar, wenige Filter (F5) → Blättern, Filter Priorität/Typ/offen/meine, Leerzustände, Suche Vor- und Nachname
- Dashboard: Statusdiagramm ohne Beschriftung, Tageslinie mit Lücken → beschriftete Balken, Tage mit 0 aufgefüllt, Kennzahlen = verlinkte Liste
- Kein Lade-/Fehlerzustand, Reiter ohne Tab-Semantik → `error.tsx` (retry), `not-found.tsx`, Dashboard-Skelett, WAI-ARIA-Reiter, Sprunglink
- Konventionen: `docs/UI_GUIDELINES.md`

Phase 4 – Prüfung (DB `claimai_p3final`): Unit+Integration 433/433, E2E 117/117,
E2E Produktions-Build (Rollen, Oberfläche, Sicherheit) 46/46 (vor den zwei
Kundensicht-Korrekturen), Typecheck ok, Lint 0 Fehler, Build ok; `/code-review`
10 Befunde behoben (5 mit Mutationsprobe bestätigt); Sicherheitsreview ohne
Befund ≥ 8, zwei vorbestehende, latente Punkte der Kundenrolle behoben
(Liste per API nur mit freigegebenen Feldern, Dashboard leitet Kunden auf
ihre Fälle um; E2E `portal-scope`, Mutationsprobe). PR #22 gemergt (`7344b2a`).

Phase 3 – erledigt:
- F1 Rückfragen per E-Mail mit befristetem Antwort-Link (`ClaimantRequest`, `/rueckfrage/[token]`)
- F2 Mitarbeitende deaktivieren/reaktivieren (Zugang endet mit der nächsten Anfrage;
  Sitzungen enden, sofern die Person nicht noch für einen anderen Mandanten arbeitet)
- F3 API-Key-Ablauf (30/90/180/365 Tage), serverseitige Laufzeitprüfung, Widerruf fremder Keys → 404
- F4 Dokumentvorschau (`?preview=1`, nur PDF/JPEG/PNG, eigene CSP, Fotos in Sandbox)
- Tests: Integration `claimant-and-members` (16), `api-key-auth` (11); E2E
  `claimant-requests` (4), `document-preview` (6), `api-keys` (10); Middleware-Unit-Tests
- Doku: `openapi/openapi.yaml`, `docs/API.md`, `docs/SECURITY_CHECKLIST.md`, `docs/ASSESSMENT.md`

Phase 3 – Prüfung (frische DB `claimai_p3final`): Unit+Integration 425/425,
E2E 99/99, E2E Produktions-Build 52/52 (vor den Review-Korrekturen), Typecheck ok,
Lint 0 Fehler, Build ok, Migrationsdiff leer, `npm audit` 0, `/code-review`
6 Befunde behoben, Sicherheitsreview ohne Befund ≥ 8. Details:
`docs/SECURITY_AUDIT.md` (Abschnitt Phase 3).

Phase 3 – abgeschlossen: PR #21 gemergt (`6fee365`).

## Umgebung

- Prüfungen gegen frisch migrierte Datenbanken (`createdb`, `prisma migrate deploy`),
  Befehle siehe `CLAUDE.md` und `.claude/skills/claimai-workflow/`.
- Keine echten KI-Aufrufe, keine Deployments, nur synthetische Daten.
