# ClaimAI – Architektur und Sicherheit im Überblick

Für IT-, Sicherheits- und Datenschutzverantwortliche von Interessenten.
Stand 27.11.2026. Kurzfassung; die Details stehen in den verlinkten
Dokumenten. Es werden **keine** Zertifizierungen (ISO 27001, SOC 2), keine
DSG-Konformität und kein Schweizer Hosting behauptet. Ein externer
Penetrationstest hat nicht stattgefunden.

## Architektur

```
Browser (Meldeformular, App, Portal)      Systeme des Versicherers (API, Webhooks)
            │                                          │
            ▼                                          ▼
   Next.js-Anwendung (App Router): Seiten, REST-API /api/v1, Middleware (CSP, CSRF, CORS)
            │                    │                     │
            ▼                    ▼                     ▼
   PostgreSQL (Prisma)    Redis (Warteschlangen,   Objektablage (S3-kompatibel,
   alle Daten mit         Rate Limits)             privat, signierte URLs)
   Mandanten-ID                 │
                                ▼
                 Worker: Malware-Scan (ClamAV) → Textauszug → KI-Analyse
                 → E-Mail → Webhooks → Aufbewahrung/Löschung (täglich)
                                │
                                ▼
                 KI-Anbieter (optional: OpenAI oder Anthropic; Standard: Simulation)
```

- Web und Worker laufen getrennt; langsame Arbeit (Scan, KI, E-Mail)
  blockiert keine Anfrage.
- Vorlage für den Betrieb: Docker-Images, Terraform für AWS (eu-central-1),
  Cloudflare-Regeln. **In diesem Projekt nie angewendet** (`docs/DEPLOYMENT.md`,
  `docs/PRODUCTION_READINESS.md`).
- Ausführlich: `docs/ARCHITECTURE.md`.

## Sicherheit (umgesetzt und getestet)

| Bereich | Massnahme |
|---|---|
| Mandantentrennung | Mandant immer aus Sitzung, API-Key oder Rückfrage-Token, nie aus Anfragedaten; jede Abfrage filtert mit der Mandanten-ID |
| Rollen | Serverseitige Prüfung je Funktion; Versicherungsnehmende sehen nur freigegebene Felder ihres eigenen Falls |
| Anmeldung | Argon2id, Sperre nach Fehlversuchen, MFA (TOTP, Pflicht für Admins in Produktion), SSO über OpenID Connect, Sitzungsende bei Inaktivität |
| Web | Content Security Policy, CSRF-Schutz, CORS-Positivliste, Rate Limits |
| Uploads | Typprüfung am Inhalt, Grössenlimits vor dem Lesen, Malware-Scan fail-closed |
| Ausgehende Aufrufe | Webhooks signiert, Schutz gegen Aufrufe ins interne Netz (SSRF, auch über IPv6-Tricks) |
| KI | Leitplanken gegen Anweisungen in Dokumenten; keine Stammdaten (Name, Adresse, E-Mail) an die KI; KI-Ergebnisse sind Vorschläge |
| Nachvollziehbarkeit | Audit-Log für Anmeldungen, Rollen, Statuswechsel, Entscheide, Dokumentzugriffe, Löschungen |
| Produktions-Gate | Start verweigert mit unsicheren Einstellungen (z. B. Platzhalter-Schlüssel, http, fehlende MFA-Pflicht); echte Daten erst nach expliziter Freigabe |

Geprüft durch automatische Tests (Unit, Integration, End-to-End im Browser)
und **Mutationstests**: gezielt eingebaute Sicherheitsfehler, die die Tests
erkennen müssen; Liste und aktuelle Anzahl in `docs/TEST_MATRIX.md`. Befunde aus internen Reviews und ihre
Behebung: `docs/SECURITY_AUDIT.md`.

## Datenschutz

Umgesetzt: Datenminimierung gegenüber KI und Webhooks, maskierte E-Mail-Adressen
in Logs, Datenexport für Betroffene, Löschanträge, Aufbewahrungsfristen je
Mandant (mindestens 365 Tage), automatische Löschung bzw. Anonymisierung nach
einer Karenzfrist von 30 Tagen.

Extern zu klären (nicht durch Software lösbar): Auftragsbearbeitungsvertrag,
Unterauftragsbearbeiter, Datenschutzerklärung, Aufbewahrungsfristen je
Versicherer, Zulässigkeit einer Übermittlung an einen KI-Anbieter (Region,
Vertrag), Region des Hostings. Vollständige Aufstellung mit Code- und
Testbezug: `docs/privacy/DATENSCHUTZ.md`.

## Restrisiken vor einem Einsatz mit echten Daten

Aus `docs/PRODUCTION_READINESS.md` (Go-Live-Checkliste):

- kein externer Penetrationstest
- Restore der Datenbank nie geprobt, kein Lasttest
- Infrastruktur-Vorlage nie angewendet
- Vertragliche und rechtliche Punkte oben offen
- Bei Ausfall von Redis lassen Rate Limits durch (wird protokolliert)
