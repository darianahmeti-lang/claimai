# Produktionsreife: Review und Checkliste

Stand Phase 7 (27.11.2026). **Es wurde nichts deployt** und keine echte
Infrastruktur angelegt oder geändert. Dieses Dokument bewertet den Stand
der Software und listet, was vor dem ersten Einsatz mit echten Daten
erledigt sein muss. Ausführliche Schritte: `DEPLOYMENT.md`,
`SECURITY_CHECKLIST.md`, `BACKUP_AND_DR.md`, `INCIDENT_RESPONSE.md`,
`privacy/DATENSCHUTZ.md`.

## 1. Gesamtbild

| Bereich | Einschätzung |
|---|---|
| Anwendung (Mandanten, Rollen, Fälle, Dokumente, KI-Vorprüfung, Rückfragen) | funktional vollständig für einen Pilotbetrieb; Sicherheitsfunktionen mit Regressions- und Mutationstests (`TEST_MATRIX.md`) |
| Konfiguration | Produktions-Gate verweigert den Start mit unsicheren Einstellungen (Abschnitt 2) |
| Infrastruktur | Vorlage vorhanden (Terraform AWS, Cloudflare-Regeln), **in diesem Projekt nie angewendet oder geprüft** |
| Betrieb | Health/Readiness, strukturierte Logs, Alarm-Vorlagen; kein Fehler-Tracker; Restore nie geprobt |
| Externe Prüfungen | kein Penetrationstest, keine rechtliche Prüfung, kein Lasttest |

**Ergebnis: nicht bereit für echte Daten**, bis die blockierenden Punkte in
Abschnitt 6 erledigt sind. Die Software verhindert das selbst: mit
`PRODUCTION_DATA_ALLOWED=false` (Standard) nimmt sie keine echten
Falldaten an (`src/security/production-gate.ts`).

## 2. Was die Software in Produktion erzwingt

`src/lib/config.ts` (`validateProductionConfig`) bricht den Start ab, wenn
in Produktion (`APP_ENV=production`) gilt:

- Entwicklungs-Platzhalter für `SESSION_SECRET` oder `CSRF_SECRET`
- `DATABASE_URL` auf localhost
- Mock-Speicher, Mock-E-Mail oder Mock-Malware-Scanner; ClamAV ohne Host
- SMTP ohne Host/Absender; Stripe aktiv ohne Schlüssel; echter KI-Anbieter ohne Schlüssel oder mit falschem Modell
- `ADMIN_MFA_REQUIRED=false`; gesetztes Bootstrap-Passwort
- fehlende Turnstile-Schlüssel (öffentliches Schadenformular)
- fehlende Angaben zum Betreiber (Impressum, Datenschutz, AGB)
- **neu in Phase 7:** `APP_URL` ohne https (Rückfrage-Links enthalten ein Zugangs-Token), `CORS_ALLOWED_ORIGINS` mit localhost oder http, `TRUSTED_PROXY_HOPS` 0 (sonst wäre die IP für Rate Limits frei wählbar)

Tests: `src/lib/config.test.ts`. `PRODUCTION_DATA_ALLOWED=false` stoppt den
Start nicht, sondern verweigert echte Daten beim Schreiben.

## 3. Infrastruktur (Vorlage `infrastructure/terraform-aws/`)

Zielbild laut `DEPLOYMENT.md`: Cloudflare → ALB (TLS) → ECS Fargate
(Web, Worker, ClamAV, Migration) → RDS PostgreSQL Multi-AZ (KMS, 14 Tage
Backups), ElastiCache Redis, S3 privat (SSE-KMS, versioniert), Secrets
Manager, CloudWatch-Alarme → SNS.

| Punkt | Stand |
|---|---|
| Terraform-Vorlage | vorhanden; in diesem Projekt weder `plan` noch `apply` ausgeführt; Terraform war in der Arbeitsumgebung nicht installiert, die Änderung in Phase 7 (Variable `trusted_proxy_hops`) ist daher nicht mit `terraform validate` geprüft |
| Proxy-Kette | `trusted_proxy_hops` steht auf 1 (sicher, solange der ALB direkt erreichbar ist). Erst wenn der ALB nur noch Cloudflare-Adressen annimmt (Sicherheitsgruppe in `main.tf`), auf 2 setzen – sonst könnten Clients ihre IP für Rate Limits selbst wählen |
| Region | Vorlage auf AWS eu-central-1 (Frankfurt); ob das den Anforderungen der Versicherer genügt (z. B. Schweiz), ist **extern** zu entscheiden – keine Aussage zu Schweizer Hosting |
| Hintergrundjobs | Worker-Prozess getrennt; Aufbewahrung/Löschung läuft täglich 03:00 UTC (`scripts/worker.ts`) |
| Malware-Scan | ClamAV als eigener Dienst; die Software weist Dateien ab, wenn der Scanner nicht klar «OK» meldet |
| Dateiablage | S3 versioniert; eine Lifecycle-Regel entfernt alte Versionen gelöschter Dateien nach `deleted_file_version_days` (Standard 30), sonst wäre eine Löschung durch die App nie endgültig. Nicht mit `terraform validate` geprüft |

## 4. Betrieb

| Thema | Stand | Offen |
|---|---|---|
| Health/Readiness | `/api/health` (ohne Abhängigkeiten), `/api/ready` (Postgres, Redis) | externes Uptime-Monitoring einrichten |
| Logs | JSON auf stdout, ohne Passwörter, Tokens, Beschreibungen; E-Mail-Adressen maskiert, auch in Job-Fehlern | zentrale Ablage, Aufbewahrung festlegen |
| Alarme | CloudWatch-Vorlagen (Fehler, 5xx, Ziele, Worker, ClamAV, Speicher, Redis) | SNS-Abo bestätigen; zusätzlich Alarm auf `rate-limit.backend_unavailable` (bei Redis-Ausfall lassen Limits durch) |
| Fehler-Tracker | keiner integriert | optional; dann Datenminimierung beachten |
| Backups | RDS 14 Tage | **Restore einmal real proben** (`BACKUP_AND_DR.md`); Backup-Frist mit Löschkonzept abstimmen |
| Vorfälle | Ablauf `INCIDENT_RESPONSE.md`, Sicherheitsvorfall-Modul | Zuständigkeiten und Meldewege benennen |
| Zugriffsprotokolle | – | Pfad `/rueckfrage/` in Load-Balancer-/CDN-Logs maskieren (Token in der URL) |
| Last | kein Lasttest durchgeführt | vor grösseren Mandanten messen |

## 5. Bekannte Restrisiken

| Risiko | Bewertung | Massnahme |
|---|---|---|
| Kein externer Penetrationstest | hoch vor Echtdaten | Test beauftragen (`SECURITY_AUDIT.md`) |
| MFA-Geheimnisse mit aus `SESSION_SECRET` abgeleitetem Schlüssel | mittel | eigenen Schlüssel (KMS) vorsehen |
| Redis-Ausfall: Rate Limits und TOTP-Einmalprüfung lassen durch (protokolliert) | mittel | Alarm einrichten, Redis hochverfügbar |
| SSO-Discovery: Adresse wird geprüft und für den Abruf erneut aufgelöst (DNS-Rebinding theoretisch möglich) | niedrig, nur von Super-Admins konfigurierbar | bei Bedarf auf gepinnte Adresse umstellen wie bei Webhooks |
| KI-Anbieter mit Gesundheitsdaten in Dokumenten | rechtlich offen | `privacy/DATENSCHUTZ.md` §8 |
| Alte API-Keys ohne Ablaufdatum | niedrig | Mandanten ersetzen lassen |
| Kein Legal Hold, keine Auskunft «auf Knopfdruck» für Meldende ohne Konto | organisatorisch | manuell, siehe Datenschutz-Doku |

## 6. Go-Live-Checkliste

**B** = blockierend (vor echten Daten zwingend) · **E** = empfohlen

| | Punkt | Wo |
|---|---|---|
| B | Infrastruktur aus der Vorlage aufsetzen, `terraform plan` prüfen lassen | `DEPLOYMENT.md` §1–5 |
| B | Alle Secrets im Secrets Manager, keine Platzhalter; Start ohne Gate-Fehler | Abschnitt 2 |
| B | E-Mail-Versand real geprüft (Einladung, Rückfrage), SPF/DKIM/DMARC | `SECURITY_CHECKLIST.md` |
| B | EICAR-Datei wird abgewiesen (Scanner arbeitet wirklich) | `DEPLOYMENT.md` §8 |
| B | Dokument-URL läuft ab, Bucket ohne URL nicht erreichbar; Vorschau-Header mit echtem S3 geprüft | `SECURITY_CHECKLIST.md` |
| B | Datenbank-Restore auf separater Instanz geprobt | `BACKUP_AND_DR.md` |
| B | Alarm-Abo bestätigt, Testalarm ausgelöst | `DEPLOYMENT.md` |
| B | MFA für Super-Admin und alle Mandanten-Admins eingerichtet | `SECURITY_CHECKLIST.md` |
| B | ALB nur für Cloudflare-Adressen öffnen, dann `trusted_proxy_hops = 2`; bis dahin 1 | Abschnitt 3 |
| B | Externer Penetrationstest, Befunde behoben | `SECURITY_AUDIT.md` |
| B | Auftragsbearbeitungsvertrag, Unterauftragsbearbeiter, Datenschutzerklärung, Aufbewahrungsfristen je Versicherer | `privacy/DATENSCHUTZ.md` §11 |
| B | Entscheid zum KI-Anbieter (oder Mock belassen) inkl. Vertrag und Region | `privacy/DATENSCHUTZ.md` §8 |
| B | `SECURITY_CHECKLIST.md` vollständig abgezeichnet, dann `PRODUCTION_DATA_ALLOWED=true` | `SECURITY_CHECKLIST.md` |
| E | `deleted_file_version_days` mit Backup-Frist und Löschkonzept abstimmen | Abschnitt 3, `privacy/DATENSCHUTZ.md` §5 |
| E | Zugriffslogs maskieren `/rueckfrage/` | Abschnitt 4 |
| E | Alarm auf Rate-Limit-Backend-Ausfall | Abschnitt 4 |
| E | KMS-Schlüssel für MFA-Geheimnisse | Abschnitt 5 |
| E | Lasttest mit synthetischen Daten | Abschnitt 4 |
| E | Externes Uptime-Monitoring auf `/api/ready` | Abschnitt 4 |
