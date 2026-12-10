# Testmatrix

Stand Phase 5 (27.11.2026). Zeigt für jede Funktion, wer sie nutzen darf,
wie die Mandantentrennung gesichert ist und welche Tests das prüfen.
Rollenregeln aus den Route-Handlern (`requireRole`) abgelesen, nicht aus
der Erinnerung.

## Ausführen

| Befehl | Inhalt | Dauer (lokal) |
|---|---|---|
| `npm test` | Unit + Integration (Vitest, echte Postgres/Redis) | ~1 min |
| `npm run test:coverage` | dasselbe mit Abdeckung (`coverage/`) | ~1 min |
| `npm run test:mutation` | Sicherheits-Mutationstests (70 Mutationen) | ~50 s |
| `npx playwright test` | E2E gegen laufenden Server und Worker | ~1,5 min |
| CI | alles oben + E2E gegen Produktions-Build, Gitleaks, `npm audit`, Docker | ~10 min |

Testdaten sind ausschliesslich synthetisch (`@example.invalid`, eigene
Mandanten pro Testdatei, Aufräumen in `afterAll`).

## Rollen × Funktionen

✔ erlaubt · ✘ verweigert (403/404) · – nicht anwendbar.
Admin = `TENANT_ADMIN`, Mgr = `MANAGER`, SB = `CLAIMS_AGENT`, Rev = `AUDITOR`, Lesen = `VIEWER`, Kunde = `CUSTOMER`.

| Funktion (Route) | Admin | Mgr | SB | Rev | Lesen | Kunde | API-Key | Tests |
|---|---|---|---|---|---|---|---|---|
| Fälle auflisten (`GET /claims`) | ✔ | ✔ | ✔ | ✔ | ✔ | nur eigene, Allow-List | ✔ lesen | `portal-scope`, `api-keys`, `tenant-isolation` (E2E); `security-hardening` (Int.) |
| Fall ansehen (`GET /claims/:id`) | ✔ | ✔ | ✔ | ✔ | ✔ | nur eigener, Allow-List | ✔ lesen | `security-hardening` (E2E+Int.), `claim-authz.test` |
| Fall erfassen (`POST /claims`) | ✔ | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | `claim-workflow`, `ui-navigation` (E2E) |
| Status ändern, Bearbeitungsschritte | ✔ | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | `claim-status-authz` (E2E, auch Prod-Build) |
| Genehmigen, Ablehnen, Betrag, Auszahlung | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | `claim-status-authz`, `settlement-authz` (E2E) |
| Dokument hochladen | ✔ | ✔ | ✔ | ✘ | ✘ | nur eigener Fall | ✘ | `security-hardening` (E2E), `documents/route.test` |
| Dokument herunterladen/Vorschau | ✔ | ✔ | ✔ | ✔ | ✔ | nur eigener Fall | ✘ | `document-preview` (E2E), `document-access` (Int.) |
| Dokument löschen | ✔ | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | `claim-workflow` (E2E) |
| Nachrichten | ✔ | ✔ | ✔ | ✘ | ✘ | nur eigener Fall, keine internen | ✘ | `security-hardening` (E2E), `tenant-admin-services` (Int.) |
| Rückfrage senden/widerrufen | ✔ | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | `claimant-requests` (E2E), `claimant-and-members` (Int.) |
| Rückfragen auflisten | ✔ | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ | `claimant-requests` (E2E) |
| Antwort über Link (ohne Konto) | – | – | – | – | – | – | – | Token statt Rolle: `claimant-requests` (E2E), `claimant-and-members` (Int.) |
| KI-Analyse starten, KI-Vorschlag entscheiden | ✔ | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | `ai-analysis`, `security-hardening` (E2E) |
| Audit-Log eines Falls | ✔ | ✔ | ✔ | ✔ | ✔ | ✘ | ✘ | `claim-workflow` (E2E) |
| Dashboard-Kennzahlen | ✔ | ✔ | ✔ | ✔ | ✔ | ✘ (Umleitung) | ✘ | `portal-scope` (E2E), `dashboard-service` (Int.) |
| Team ansehen | ✔ | ✔ | ✘ | ✔ | ✘ | ✘ | ✘ | `security-hardening` (E2E) |
| Einladen, Rolle ändern, deaktivieren | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | `claimant-requests`, `security-hardening` (E2E); `claimant-and-members` (Int.) |
| API-Keys | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | `api-keys` (E2E), `api-key-auth` (Int.) |
| Webhooks | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | `webhooks` (E2E), `tenant-admin-services` (Int.) |
| Regeln | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | `ui-navigation` (E2E), `tenant-admin-services` (Int.) |
| Mandanten-Einstellungen, Abrechnung | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | `legal-and-billing` (E2E) |
| Datenschutz: Löschung (Fall, Kunde, Dokument) | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | `security-hardening` (E2E), `privacy-service` (Int.) |
| Datenschutz: eigenes Konto löschen | ✔* | ✔ | ✔ | ✔ | ✔ | ✔ | ✘ | `privacy-service` (Int.); *nicht als letzter aktiver Admin |
| Super-Admin (Mandanten, SSO, Vorfälle) | nur `SUPER_ADMIN` | | | | | | | `sso` (E2E), `tenant-context` (Int.) |

## Mandantentrennung

Der Mandant kommt immer aus `requireTenantContext()` (Sitzung + aktive
Mitgliedschaft), aus dem API-Key oder aus der Zeile des Rückfrage-Tokens,
nie aus Request-Daten.

| Prüfung | Tests |
|---|---|
| Mandant aus Sitzung; Cookie wählt nur unter eigenen aktiven Mitgliedschaften; gesperrter Mandant, deaktivierte/eingeladene Mitgliedschaft | `tenant-context.integration` |
| Fälle, Dokumente, Nachrichten, Analysen eines anderen Mandanten | `tenant-isolation` (E2E + Int.), `document-access`, `tenant-admin-services` |
| Datenschutz-Löschung über Mandantengrenzen (S1) | `privacy-service`, `security-hardening` |
| API-Key liest nur eigenen Mandanten | `api-key-auth`, `api-keys` (E2E) |
| Webhooks, Zustellungen, Regeln eines anderen Mandanten | `tenant-admin-services` |
| Rückfrage-Link erreicht nur seinen Fall | `claimant-and-members`, `claimant-requests` (E2E) |
| Deaktivierung wirkt nicht auf andere Mandanten | `claimant-and-members` |
| Kennzahlen ohne fremde Daten | `dashboard-service` |

## Sicherheitsbefunde → Regressionstest → Mutation

| Befund | Test | Mutation (`npm run test:mutation`) |
|---|---|---|
| S1 Privacy-Löschung fremder Mandanten | `privacy-service`, `security-hardening` | `S1-privacy-tenant` |
| S2 Kundensicht | `security-hardening`, `portal-scope` (E2E) | `S2-customer-list-allowlist`, `S2-customer-detail-staff` |
| S3 Nur-Lese-Rollen schreiben | `security-hardening` (E2E), `claim-authz.test` | – (E2E) |
| S4 IP vom vertrauenswürdigen Proxy-Hop | `rate-limit.test` | `S4-trusted-proxy-hop` |
| S5 CSRF-Ausnahme nur Stripe | `middleware.test` | `S5-csrf-exemption` |
| S6 Upload-Grösse vor dem Lesen | `documents/route.test` | – |
| S7 Sitzungsende (Leerlauf, Widerruf, gelöschtes Konto) | `session.integration` | `S7-idle-timeout`, `S7-revoked-session`, `S7-deleted-account` |
| S8 Letzter Admin (inkl. gleichzeitiger Änderungen) | `claimant-and-members`, `security-hardening` | `S8-last-admin`, `S8-last-admin-demotion`; Sperre manuell geprüft |
| S9 TOTP einmalig | `security-hardening` | `S9-totp-single-use` |
| S11 Reset-Links entwerten | `security-hardening` | `S11-reset-links` |
| S13 SSRF über getarnte IPv6-Adressen | `ssrf-guard.test`, `tenant-admin-services` | `S13-ssrf-mapped-ipv6` |
| S14 ClamAV fail-closed | `malware-scan.clamav.test` | `S14-clamav-fail-closed` |
| S15 Letzter Admin löscht eigenes Konto (inkl. gleichzeitiger Löschungen) | `privacy-service`, `security-hardening` (E2E) | `S15-last-admin-self-delete` |
| F1 Rückfrage-Link (Ablauf, Widerruf, kein Versand nach Widerruf) | `claimant-and-members` | `F1-claimant-link-expiry`, `F1-revoked-email` |
| F2 Deaktivierung | `claimant-and-members` | `F2-sessions-other-tenants`, `F2-cancelled-invitation` |
| F3 API-Key Widerruf und Ablauf | `api-key-auth` | `F3-api-key-revoked`, `F3-api-key-expiry` |
| F4 Freigabe erst nach Malware-Scan | `document-access`, `document-preview` (E2E) | `F4-scan-gate` |
| Rollen/Mandant allgemein | `tenant-context`, `claim-authz.test` | `T1`–`T4` |
| Webhooks, Nachrichten, Regeln | `tenant-admin-services` | `W1`, `W2`, `M1`, `M2`, `R1` |
| Webhooks: deaktiviert, Retries, andere Mandanten, Signatur-Secret | `webhook.integration` | `W3`, `W4`, `W5` |
| Test-Warteschlangen je Datei, Bereinigung nur des eigenen Präfixes | `webhook.integration` (`src/test/setup-queues.ts`) | `Q1` |
| Datenschutz-Export: nur eigener Mandant, freigegebene Felder (Abschlussreview F1) | `export-generate.integration` | `X1`, `X2` |
| Nachrichten-API für Versicherungsnehmende ohne Mitarbeiterdaten (F2) | `security-hardening` (E2E) | – |
| Login verrät keine Konten, auch nicht über die Sperre (F3) | `security-hardening` (E2E), `auth-service.integration` | – |
| Schadennummern ohne gemeinsamen fortlaufenden Zähler (F4) | `claim-number.test`, `claim-service.integration` | `N1` |
| S16 Löschung vollständig (Karenzfrist, Anonymisierung, E-Mail-Einträge) | `retention-cleanup.integration` | `D1`–`D7` |
| S17/S23 Maskierung in Audit, Logs und Warteschlange | `privacy.test`, `email-masking.integration` | `D16`, `D17` |
| S20 Untergrenze der Aufbewahrung | `retention-settings.test`, `retention-cleanup.integration` | `D8` |
| S21 Platzhalter-Adressen nicht vorab registrierbar | `privacy.test`, `retention-settings.test` | `D15` |
| S22, S24, S25 Policen, Audit-Begründungen und -Fristen, Wettlauf bei Löschanträgen, Rollen | `retention-cleanup.integration` | `D9`–`D14` |
| Menschlicher Entscheid zur KI-Analyse (nur eigener Mandant, nur einmal, Begründung beim Widerspruch) | `ai-decision-service.integration`, `ai-analysis` (E2E) | `AD1`, `AD2` |
| Demo-Szenario: nie in Produktion, nur synthetisch, die KI entscheidet nichts | `demo/scenario.integration` | `DEMO1`, `DEMO2` |
| S18 Produktions-Gate (https, CORS, Proxy-Hops) | `config.test` | `P7-https-app-url`, `P7-trusted-proxy-hops` |
| Doppelte Rechnungen über Fälle: nur im Mandanten, ohne gelöschte Fälle, nie mit sich selbst | `invoice-duplicates.integration` | `I1`–`I3` |
| Befunde bestätigen/verwerfen: nur im Mandanten, nicht bei gelöschten Fällen, Verwerfen nur mit Begründung; Nur-Lese-Rollen 403 | `finding-review.integration`, E2E `ai-analysis` | `R1`–`R3` |
| Rechnungsextraktion: Bewertung je Wert (richtig/falsch/fehlend/zusätzlich/erfunden), perfekter Leser = 100 % und erwartete Befunde, Budgetsperre, Anfrage ohne Zusammenfassung/Empfehlung | `extraction-score` | – |
| QR-Rechnung: Code aus PDF, Scan und Foto gelesen; Abgleich nur mit bestätigten gedruckten Werten; anderes Konto → Fachstelle; Duplikat über QR-Referenz auch ohne Text | `qr-reader`, `invoice-audit`, `text-identity-qr`, `invoice-duplicates.integration`, E2E `invoice-audit-flow` | – |
| Prüfqualität (Bewertungen je Regel): nur im Mandanten, ohne gelöschte Fälle; Viewer 404 | `finding-review-stats.integration`, E2E `ai-analysis` | `Q1`–`Q2` |
| Prüfbericht: nur Mitarbeitende, Kunde und fremder Mandant 404, Öffnen im Audit-Log | E2E `ai-analysis`, `portal-scope` | – |

## Abdeckung (Unit + Integration)

Routen und Seiten werden über E2E geprüft und erscheinen nicht in dieser Zahl.

| Modul | vor Phase 5 | nach Phase 5 |
|---|---|---|
| gesamt (Zeilen) | 58.6 % | 62.5 % |
| `server/tenant-context.ts` | 18 % | 100 % |
| `server/claim-authz.ts` | 50 % | 100 % |
| `services/privacy-service.ts` | 57 % | 100 % |
| `security/ssrf-guard.ts` | 60 % | 96 % |
| `security/malware-scan.ts` | 29 % | 94 % |
| `services/webhook-service.ts` | 36 % | 94 % |
| `services/message-service.ts` | 0 % | 100 % |
| `services/rules-service.ts` | 0 % | 100 % |

Unit + Integration: 516 Tests in 53 Dateien (vorher 433 in 47).

## Bekannte Grenzen

- Echte externe Dienste werden nicht aufgerufen: KI-Anbieter (Mock),
  E-Mail (Mock-Outbox), S3 (lokaler Speicher), ClamAV (Test-Server im Test),
  Stripe (nicht konfiguriert), echter Identity-Provider (Mock-IdP). Vor dem
  Produktivbetrieb mit echter Infrastruktur prüfen (`docs/SECURITY_CHECKLIST.md`).
- `billing-service` ist praktisch ungetestet (Stripe, kostenpflichtig, nicht freigegeben).
- Kein Lasttest, kein externer Penetrationstest.
