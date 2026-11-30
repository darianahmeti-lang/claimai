# ClaimAI – Abschlussbericht (Final Assessment), Master-Auftrag Phase 1–9

Stand 30.11.2026. Grundlage: `main` nach Phase 9 (`942a2db`). Ausgangspunkt
vor Phase 1: `331a3c2`. Es wurde **nichts deployt**, keine produktiven
Systeme verändert, keine echten Kunden- oder Versicherungsdaten verwendet und
keine Aufrufe an OpenAI oder Anthropic gemacht (`AI_PROVIDER=mock`). Alle
Zahlen unten stammen aus tatsächlich ausgeführten Läufen.

## 1. Was umgesetzt wurde

| Phase | Inhalt |
|---|---|
| 1 | Bestandsaufnahme (`docs/ASSESSMENT.md`), verbindlicher Entwicklungsablauf für Claude Code (`CLAUDE.md`, Skills `claimai-workflow`, `claimai-security-check`, `steward`, Agent `claimai-security-reviewer`) |
| 2 | Sicherheitsaudit aller Routen, Services, Jobs und Seiten; Befunde S1–S12 behoben (u. a. mandantenübergreifende Löschung, Kundensicht mit internen Daten, Schreibrechte von Nur-Lese-Rollen, fälschbare Client-IP, CSRF-Ausnahme, Leerlauf-Timeout, letzter Admin, TOTP-Wiederverwendung) |
| 3 | Fehlende Funktionen: Rückfragen an Meldende per befristetem Link (F1), Mitarbeitende deaktivieren (F2), Ablauf von API-Keys (F3), Dokumentvorschau (F4) |
| 4 | Oberfläche: mobile Navigation, deutsche Bezeichnungen statt interner Codes, Fallliste mit Blättern und Filtern (F5), Dashboard, Lade- und Fehlerzustände, Tastaturbedienung der Reiter |
| 5 | Testabdeckung (Unit+Integration 58.6 % → 62.5 % Zeilen), wiederholbare Sicherheits-Mutationstests in der CI, Testmatrix; neue Befunde S13–S15 behoben (SSRF über getarnte IPv6, ClamAV nicht fail-closed, letzter Admin löscht eigenes Konto) |
| 6 | Datenschutz-Dokumentation (`docs/privacy/DATENSCHUTZ.md`: umgesetzt / Betrieb / extern); Löschung technisch vervollständigt (S16), Maskierung von Personendaten (S17), Befunde S19–S25 |
| 7 | Produktionsreife-Review und Go-Live-Checkliste (`docs/PRODUCTION_READINESS.md`), Produktions-Gate erweitert (S18); kein Deployment |
| 8 | Verkaufsunterlagen (`docs/sales/`), Demo-Szenario mit fünf synthetischen Fällen (`npm run demo:scenario`), Entscheid zur KI-Analyse als atomarer Service |
| 9 | Endprüfung (Abschnitte 6–7); Webhook-Tests isoliert (eigener Warteschlangen-Präfix je Testdatei, gezielte Bereinigung) und ergänzt (deaktivierte Webhooks, Retries, andere Mandanten, Signatur-Secret); Befunde des Abschlussreviews behoben (F1–F4, Abschnitt 5); dieser Bericht |

## 2. Was bereits vorhanden war (vor Phase 1, Stand `331a3c2`)

Laut Bestandsaufnahme: Next.js-16-Anwendung mit öffentlichem Meldeformular,
Mitarbeiter-App, Kundenportal und Super-Admin-Bereich; PostgreSQL/Prisma,
BullMQ-Worker (Scan, Extraktion, KI, E-Mail, Webhooks, Export, Aufbewahrung);
Sitzungen in der DB, Argon2id, TOTP-MFA mit Admin-Pflicht, OIDC-SSO je Mandant;
sechs Mandantenrollen und Super-Admin; KI-Analyse v2 mit Belegprüfung, Regeln,
Leitplanken und 60-Fälle-Benchmark (Mock, OpenAI, Anthropic); HMAC-signierte
Webhooks mit SSRF-Schutz; lesende API-Keys; Stripe-Billing; CI mit Lint,
Typecheck, Gitleaks, Unit/Integration, E2E (dev und Produktions-Build),
npm audit, Docker-Build; Terraform-Vorlage AWS; umfangreiche Doku und
Datenschutz-Vorlagen. Korrektur zur Bestandsaufnahme: dort stand «40+
additive Migrationen»; vor Phase 1 waren es tatsächlich 10, heute 12 (`docs/ASSESSMENT.md` korrigiert).

## 3. Geänderte Dateien

Von `331a3c2` (vor Phase 1) bis zum Merge von Phase 9 (`942a2db`): **171 Dateien, +9'302 / −497 Zeilen**, davon 74 neu (inkl. dieses Berichts).

| Bereich | Dateien |
|---|---|
| `src/app` (Routen, Seiten) | 37 |
| `src/services` | 26 |
| `docs` (inkl. `docs/sales`, `docs/privacy`) | 22 |
| `src/security` | 12 |
| `e2e` | 10 |
| `src/components` | 9 |
| `src/jobs`, `src/domain` | je 7 |
| `src/server`, `src/lib`, `.claude` | je 4 |
| `scripts`, `prisma`, `infrastructure` | je 3 |

Vollständige Liste: `git diff --stat 331a3c2 942a2db`.

## 4. Datenbankmigrationen

Im Master-Auftrag zwei neue, rein additive Migrationen (keine gelöscht oder
geändert):

| Migration | Phase | Inhalt |
|---|---|---|
| `20261126160000_session_last_seen` | 2 | Spalte `Session.lastSeenAt` für das Leerlauf-Timeout (S7) |
| `20261126170000_claimant_requests_api_key_expiry` | 3 | Tabelle `ClaimantRequest` (Rückfragen per Link), Ablaufdatum für API-Keys |

Prüfung (30.11.2026): alle 12 Migrationen auf eine leere Datenbank angewendet
(`prisma migrate deploy`), danach `prisma migrate diff` gegen
`schema.prisma`: **keine Abweichung** (Exit-Code 0). Phase 9 enthält keine Migration.

## 5. Behobene Sicherheitsprobleme

Vollständig mit Behebung und Test in `docs/SECURITY_AUDIT.md`; Regressionstests
und Mutationen je Befund in `docs/TEST_MATRIX.md`.

| # | Schwere | Befund (kurz) | Phase |
|---|---|---|---|
| S1 | Kritisch | Datenschutz-Löschung erreichte Fälle, Kunden und Dokumente anderer Mandanten | 2 |
| S2 | Hoch | Kundensicht enthielt interne Notizen, KI-Analysen, Reserven, Mitarbeiterdaten | 2 |
| S3 | Hoch | Revision/Nur-Lesen konnten Dokumente hochladen und Nachrichten senden | 2 |
| S4 | Hoch | Client-IP fälschbar; MFA-Codes mit wechselnder IP unbegrenzt ratbar | 2 |
| S5 | Mittel | CSRF-Ausnahme für alle `/webhooks/`-Pfade | 2 |
| S6 | Mittel | Upload-Body vor der Grössenprüfung gelesen | 2 |
| S7 | Mittel | Kein Leerlauf-Timeout für Sitzungen | 2 |
| S8 | Mittel | Letzter Admin entfernbar; Kundenzugang zu Mitarbeiterrolle änderbar | 2 |
| S9 | Niedrig | TOTP-Codes wiederverwendbar | 2 |
| S10 | Niedrig | Ausfall des Rate-Limiter-Backends ohne Log | 2 |
| S11 | Niedrig | Offene Reset-Links blieben nach Zurücksetzung gültig | 2 |
| S12 | Niedrig | Zuweisung an Nicht-Mitarbeitende, KI-Entscheid überschreibbar, Längenlimits, `X-Powered-By` | 2 |
| S13 | Hoch | SSRF über getarnte IPv6-Adressen bei Webhooks | 5 |
| S14 | Hoch | ClamAV-Scan nicht fail-closed | 5 |
| S15 | Mittel | Letzter aktiver Admin konnte eigenes Konto löschen; Wettlauf beim Admin-Schutz | 5 |
| S16 | Mittel | «Gelöschte» Daten blieben unbegrenzt gespeichert | 6 |
| S17 | Niedrig | Unmaskierte E-Mail-Adressen in Audit-Log und Logs | 6 |
| S18 | Mittel | Produktions-Gate prüfte https, CORS und Proxy-Hops nicht | 7 |
| S19 | Mittel | Versionierter S3-Bucket ohne Lifecycle-Regel (Löschung nie endgültig) | 6/7 |
| S20 | Mittel | Aufbewahrung auf 1 Tag setzbar (Fälle und Audit-Log zerstörbar) | 6/7 |
| S21 | Mittel | Platzhalter-Adresse vorab registrierbar, blockierte die Anonymisierung | 6/7 |
| S22 | Niedrig | Police einer anderen Person mitgelöscht | 6/7 |
| S23 | Niedrig | Maskierung im Worker-Log und in der Warteschlange unvollständig | 6/7 |
| S24 | Niedrig | Audit ohne Mandant ohne Frist; Begründungen überdauerten den Fall | 6/7 |
| S25 | Niedrig | Wettlauf bei Löschanträgen; Rollen des verknüpften Kontos | 6/7 |

Abschlussreview Phase 9 (systematisch über alle Routen, Seiten und Jobs):

| # | Schwere | Befund | Behebung |
|---|---|---|---|
| F1 | Mittel (latent) | Datenschutz-Export enthielt rohe Fallzeilen (Reserve, Priorität, Zuweisung, gelöschte Dokumente mit Textauszug, Speicherschlüssel) und Daten anderer Mandanten (Kundenprofil, Mitgliedschaften) | Export nur im eigenen Mandanten, Fälle in der freigegebenen Portalsicht; noch gehaltene gelöschte Datensätze markiert |
| F2 | Niedrig | Nachrichten-API zeigte Versicherungsnehmenden Namen und IDs von Mitarbeitenden | gleiche Allow-List wie die Fallsicht |
| F3 | Niedrig | Login verriet Konten (423 bei Sperre, keine Passwortprüfung bei unbekannter Adresse) | gleiche Antwort wie falsche Zugangsdaten, Dummy-Prüfung |
| F4 | Niedrig | Schadennummern aus einem für alle Mandanten gemeinsamen Zähler verrieten das Volumen anderer Versicherer | geschlüsselte Permutation je Jahr, Format und Eindeutigkeit unverändert |
| – | Niedrig | Webhook: Zustellung an deaktivierten Webhook blieb dauerhaft «ausstehend»; Erstellen gab das Secret im Webhook-Objekt mit zurück; Test/erneut senden an deaktivierten Webhook täuschte Erfolg vor | als fehlgeschlagen mit Grund, Secret nur separat, 409 |
| – | Niedrig | Zuweisung gelöschter Fälle möglich | abgelehnt |

Dazu die Befunde der `/code-review`-Läufe jeder Phase (alle behoben bzw. begründet
belassen, siehe PRs). Bewusste Ausnahme von der Regel «jede Abfrage mit
`tenantId`»: die Prüfung, ob eine Schadennummer schon vergeben ist, läuft
plattformweit (Nummern sind global eindeutig; gelesen wird nur die Existenz).

## 6. Ausgeführte Prüfungen

Alle auf dem Phase-9-Branch, lokal mit frisch migrierter Test-Datenbank,
synthetischen Daten und `AI_PROVIDER=mock`:

| Prüfung | Werkzeug |
|---|---|
| Typecheck | `tsc --noEmit` |
| Lint | ESLint (`npm run lint`) |
| Unit + Integration | Vitest gegen echte Postgres/Redis, eigene Warteschlangen je Testdatei |
| Sicherheits-Mutationstests | `npm run test:mutation` (gezielt eingebaute Fehler müssen von Tests erkannt werden) |
| E2E | Playwright gegen frisch gestarteten Dev-Server mit Worker |
| Produktions-Build + E2E | `next build`, Standalone-Server; Rollen, Kundensicht, Portal, Rückfragen, KI-Analyse, Webhooks |
| Migrationen | `prisma migrate deploy` auf leere DB, `prisma migrate diff` |
| Abhängigkeiten | `npm audit --audit-level=high` |
| Code-Review | `/code-review` (high) auf den Phase-9-Diff |
| Sicherheitsreview | systematischer Review aller Routen, Seiten und Jobs (Rollen, Mandanten, Kundensicht, «KI entscheidet nie»); `/security-review` auf den Phase-9-Diff |
| CI | GitHub Actions (6 Checks) auf dem PR |

## 7. Tatsächliche Ergebnisse

| Prüfung | Ergebnis |
|---|---|
| Typecheck | 0 Fehler |
| Lint | 0 Fehler, 8 Warnungen (unverändert seit Phase 1) |
| Unit + Integration | **586 / 586** (61 Dateien) |
| Mutationstests | **61 / 61** erkannt |
| E2E Dev-Server | **120 / 120** |
| Produktions-Build | erfolgreich |
| E2E Produktions-Build | **52 / 52** |
| Migrationen | 12 angewendet, keine Abweichung zum Schema |
| `npm audit` | 0 Schwachstellen |
| `/code-review` Phase 9 | 9 Befunde: 8 behoben, 1 begründet belassen (s. o.) |
| Abschlussreview | kein Befund «hoch»; F1–F4 behoben. Bestätigt: Mandantentrennung auf allen Routen, Rollenprüfung auf allen schreibenden Routen, «KI entscheidet nie» |
| `/security-review` Phase 9 | kein Befund mit Konfidenz ≥ 8 |
| CI | siehe Abschnitt 10 |

Hinweis zur Nachvollziehbarkeit: Während der Arbeit gab es zwei rein lokale
Fehlbilder, die keine Codefehler waren und so dokumentiert sind (`PROJECT_PROGRESS.md`):
E2E gegen einen seit Stunden laufenden Dev-Server (Seiten luden laufend neu; frisch
gestartet 118/118) und ein Produktions-E2E, dessen Mail-Ablage im Arbeitsverzeichnis
des Standalone-Servers lag. Kein Test wurde abgeschwächt oder übersprungen.

## 8. Verbleibende Risiken und externe Voraussetzungen

Aus `docs/PRODUCTION_READINESS.md` und `docs/privacy/DATENSCHUTZ.md`:

**Blockierend vor echten Daten**
- Kein externer Penetrationstest.
- Infrastruktur-Vorlage (Terraform AWS) nie angewendet und nicht mit
  `terraform validate` geprüft (Terraform in der Arbeitsumgebung nicht installiert).
- Datenbank-Restore nie geprobt; kein Lasttest.
- E-Mail-Versand, ClamAV und S3 nur mit Mock bzw. lokal geprüft.
- Verträge und Rechtliches: Auftragsbearbeitung, Unterauftragsbearbeiter,
  Datenschutzerklärung, Aufbewahrungsfristen je Versicherer, Zulässigkeit eines
  KI-Anbieters (Region, Vertrag, Gesundheitsdaten in Dokumenten), Region des Hostings.
- MFA für alle Admins einrichten, Security-Checkliste abzeichnen, erst dann
  `PRODUCTION_DATA_ALLOWED=true`.

**Weitere Restrisiken**
- KI-Qualität mit einem echten Modell nie gemessen (nur Simulation).
- Bei Redis-Ausfall lassen Rate Limits durch (protokolliert).
- MFA-Geheimnisse mit aus `SESSION_SECRET` abgeleitetem Schlüssel.
- Kein Legal Hold; keine Auskunft «auf Knopfdruck» für Meldende ohne Konto.
- Keine Schnittstelle für Policen-Stammdaten; `aiOutputRetentionDays` wird
  nicht angewendet.
- Listenpreise in `src/lib/plans.ts` vom Betreiber zu bestätigen.
- Webhook-Secrets werden von der Anwendung nicht verschlüsselt gespeichert
  (Verschlüsselung der Datenbank ist Sache des Betriebs).
- Aus dem Abschlussreview unter der Schwelle, nicht behoben: MFA lässt sich mit
  einer gültigen Sitzung ohne aktuellen Code neu einrichten; die
  Mandanten-Einstellungen sind für alle Rollen lesbar; die öffentliche Meldung
  hängt sich an eine bestehende Person (E-Mail) bzw. Police (Nummer) an.
- Schadennummern-Schlüssel hängt an `SESSION_SECRET`; alle Instanzen müssen ihn
  gemeinsam wechseln.

## 9. Status der Phasen

| Phase | Status | PR | Merge-Commit |
|---|---|---|---|
| 1 Bestandsaufnahme, Workflow | abgeschlossen | [#19](https://github.com/darianahmeti-lang/claimai/pull/19) | `a5ae347` |
| 2 Sicherheitsaudit | abgeschlossen | [#20](https://github.com/darianahmeti-lang/claimai/pull/20) | `e3393aa` |
| 3 Funktionalität | abgeschlossen | [#21](https://github.com/darianahmeti-lang/claimai/pull/21) | `6fee365` |
| 4 Oberfläche | abgeschlossen | [#22](https://github.com/darianahmeti-lang/claimai/pull/22) | `7344b2a` |
| 5 Testabdeckung | abgeschlossen | [#23](https://github.com/darianahmeti-lang/claimai/pull/23) | `9d1fb6a` |
| 6 Datenschutz | abgeschlossen | [#24](https://github.com/darianahmeti-lang/claimai/pull/24) | `0453f03` |
| 7 Produktionsreife (ohne Deployment) | abgeschlossen | [#24](https://github.com/darianahmeti-lang/claimai/pull/24) | `0453f03` |
| 8 Verkauf, Demo | abgeschlossen | [#25](https://github.com/darianahmeti-lang/claimai/pull/25) | `599910c` |
| 9 Abschlussprüfung, Bericht | abgeschlossen | [#26](https://github.com/darianahmeti-lang/claimai/pull/26) | `942a2db` |

Testentwicklung (Unit+Integration / E2E Dev-Server / Mutationen): Phase 2
403 / 84 / – · Phase 3 425 / 99 / – · Phase 4 433 / 117 / – · Phase 5 516 / 118 / 31 ·
Phase 6/7 551 / 118 / 50 · Phase 8 566 / 118 / 54 · Phase 9 586 / 120 / 61.

## 10. GitHub- und PR-Status

- Alle Phasen 1–8 über eigene Branches und PRs nach `main` gemergt, jeweils
  mit 6/6 grüner CI auf dem gemergten Head (Methode `merge`, kein Force-Push).
- Phase 9: Branch `claude/phase9-final`, [PR #26](https://github.com/darianahmeti-lang/claimai/pull/26), CI 6/6 grün auf `8367d2d`, gemergt (`942a2db`). Dieser Eintrag folgt mit einem separaten Doku-PR.
- Kein Deployment ausgelöst (`deploy.yml` läuft ohne AWS-Rolle bewusst nicht).
