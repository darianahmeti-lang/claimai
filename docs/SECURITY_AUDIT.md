# Sicherheitsaudit Phase 2 (26.11.2026)

Code-Review aller API-Routen, Services, Jobs und Seiten (Auth, Mandanten,
Rollen, Uploads, Webhooks, API-Keys, KI). Keine externe Prüfung; kein
Penetrationstest durch Dritte.

## Befunde und Status

| # | Schwere | Befund | Status |
|---|---|---|---|
| S1 | Kritisch | Privacy-Löschung erreichte Datensätze anderer Mandanten | behoben, Integration + E2E |
| S2 | Hoch | Kunden erhielten interne Notizen, KI-Analysen, Reserven, Mitarbeiterdaten | behoben (Allow-List-Sicht), Integration + E2E |
| S3 | Hoch | Nur-Lese-Rollen konnten Dokumente und Nachrichten hinzufügen | behoben, E2E |
| S4 | Hoch | IP aus fälschbarem X-Forwarded-For; MFA-Codes unbegrenzt ratbar | behoben (`TRUSTED_PROXY_HOPS`, Limit pro Konto), Unit |
| S5 | Mittel | CSRF-Ausnahme für alle `/webhooks/`-Pfade | behoben, Unit + E2E |
| S6 | Mittel | Upload-Body vor Grössenprüfung gelesen | behoben (100 MB vor dem Lesen) |
| S7 | Mittel | Kein Leerlauf-Timeout | behoben (`SESSION_IDLE_MINUTES`, Standard 60) |
| S8 | Mittel | Letzter Admin entfernbar; Kundenzugang zu Mitarbeiterrolle | behoben, Integration |
| S9 | Niedrig | TOTP-Codes wiederverwendbar | behoben, Integration |
| S10 | Niedrig | Rate-Limiter-Ausfall ohne Log | behoben |
| S11 | Niedrig | Alte Reset-Links blieben gültig | behoben, Integration |
| S12 | Niedrig | Zuweisung an Nicht-Mitarbeitende, KI-Entscheid überschreibbar, Längenlimits, `X-Powered-By` | behoben |

KI-Sicherheit: Dateinamen werden jetzt ebenfalls auf eingeschleuste
Anweisungen geprüft; KI-Ergebnisse sind für Kunden nicht mehr sichtbar.

## Scans
- `npm audit`: 0 Schwachstellen.
- Gitleaks (lokal 8.21.2): 7 Treffer «generic-api-key» in Testdateien –
  synthetische Testpasswörter, Fehlalarme. CI läuft mit Gitleaks 8.30.1.
- `/security-review` auf den Diff: keine Befunde mit hoher Konfidenz.

## Offen (benötigt Entscheid oder externe Mittel)
- Externer Penetrationstest vor Echtdaten.
- Eigener Schlüssel (KMS) für MFA-Geheimnisse statt Ableitung aus `SESSION_SECRET`.
- `TRUSTED_PROXY_HOPS` muss zur realen Infrastruktur passen (ALB = 1, Cloudflare + ALB = 2).
