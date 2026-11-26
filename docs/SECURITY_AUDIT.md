# Sicherheitsaudit Phase 2 (26.11.2026)

Code-Review aller API-Routen, Services, Jobs und Seiten (Auth, Mandanten,
Rollen, Uploads, Webhooks, API-Keys, KI). Interne Prüfung, keine externe
Prüfung und kein Penetrationstest durch Dritte.

## Befunde, Behebung und Regressionstests

| # | Schwere | Befund | Behebung (Code) | Regressionstest |
|---|---|---|---|---|
| S1 | Kritisch | Privacy-Löschung erreichte Fälle, Kunden und Dokumente anderer Mandanten | `privacy-service.ts`: Ziel wird mit `{ id, tenantId }` gesucht, Updates mandantengefiltert | Integration `security-hardening` (3 Fälle), E2E `security-hardening` |
| S2 | Hoch | Kunden erhielten interne Notizen, KI-Analysen, Reserven, Statusgründe, Mitarbeiterdaten (API und Seiten-Payload) | `customerClaimView` (Allow-List) in API und Seite; KI- und Audit-Reiter für Kunden ausgeblendet | Integration `security-hardening`, E2E (API + HTML der Seite) |
| S3 | Hoch | Revision/Nur-Lesen konnten Dokumente hochladen und Nachrichten senden | `UPLOAD_ROLES` in Upload- und Nachrichten-Route | E2E `security-hardening` |
| S4 | Hoch | IP aus fälschbarem `X-Forwarded-For`; MFA-Codes mit wechselnder IP unbegrenzt ratbar | IP vom vertrauenswürdigen Proxy-Hop (`TRUSTED_PROXY_HOPS`); Limit `mfa-user` pro Konto | Unit `rate-limit.test.ts`, E2E (10 × 401, dann 429 trotz wechselnder IP) |
| S5 | Mittel | CSRF-Ausnahme für jeden Pfad mit `/webhooks/` (auch Mandanten-Webhook-Verwaltung) | Ausnahme nur für `/api/webhooks/` (Stripe) | Unit `middleware.test.ts`, E2E |
| S6 | Mittel | Upload-Body wurde vor der Grössenprüfung gelesen | 411/413 anhand `Content-Length` vor Lesen und Anmeldung (max. 100 MB) | Route-Test `documents/route.test.ts` |
| S7 | Mittel | Kein Leerlauf-Timeout | `SESSION_IDLE_MINUTES` (Standard 60), Migration `Session.lastSeenAt` (additiv) | Integration `session.integration.test.ts` |
| S8 | Mittel | Letzter Admin entfernbar; Kundenzugang zu Mitarbeiterrolle änderbar | Schutz für letzten aktiven Admin; Kundenzugänge gesperrt | Integration (inkl. eingeladener Admin bleibt änderbar), E2E |
| S9 | Niedrig | TOTP-Codes innerhalb ihres Fensters wiederverwendbar | Einmalverwendung (`consumeOnce`, Redis `SET NX`) | Integration, Unit |
| S10 | Niedrig | Ausfall des Rate-Limiter-Backends ohne Log | `logger.error("rate-limit.backend_unavailable")` | Unit `rate-limit-failopen.test.ts` |
| S11 | Niedrig | Andere offene Reset-Links blieben nach einer Zurücksetzung gültig | Alle offenen Links des Kontos werden entwertet | Integration |
| S12 | Niedrig | Zuweisung an Nicht-Mitarbeitende; KI-Entscheid überschreibbar; kein Längenlimit für Begründungen; `X-Powered-By`; Injection über Dateinamen ungeprüft | Zuweisung nur an aktive Mitarbeitende; ein Entscheid pro abgeschlossenem Lauf; Limits; Header aus; Dateinamen werden mitgeprüft | Integration, E2E (Zuweisung, Limit, Entscheid, Header), Unit (Dateiname) |

Stichprobe zur Testwirksamkeit: Für S1, S2, S7, S9 und S10 wurde die Behebung
testweise entfernt; der jeweilige Regressionstest schlug jedes Mal fehl.

## Abschlussprüfung (26.11.2026, Branch `claude/phase2-security`)

Gegen eine frisch migrierte Datenbank (nur die Phase-2-Migrationen):

| Prüfung | Ergebnis |
|---|---|
| Unit + Integration (`npm test`) | 403 von 403 bestanden, 44 Dateien |
| E2E (Entwicklungsserver, volle Suite) | 84 von 84 bestanden, 12 Dateien |
| E2E gegen Produktions-Build (RBAC + Sicherheit) | 32 von 32 bestanden |
| Typecheck | ohne Fehler |
| Lint | 0 Fehler, 8 bekannte Warnungen (unverändert) |
| Produktions-Build | erfolgreich |
| Migrationsprüfung (`prisma migrate diff`) | keine Abweichung |
| `npm audit` | 0 Schwachstellen |
| Gitleaks (lokal 8.21.2) | 7 Treffer «generic-api-key» in Testdateien = synthetische Testpasswörter (Fehlalarme); CI mit 8.30.1 grün |
| `/code-review` (high) | 4 Befunde (2 Fehler, 2 Kleinigkeiten), alle behoben |
| `/security-review` | keine Befunde mit Konfidenz ≥ 8 |

Massgeblich für den Merge ist zusätzlich die CI auf dem finalen Commit (PR #20).

## Offen (braucht Entscheid, Infrastruktur oder externe Mittel)

- Externer Penetrationstest vor Echtdaten.
- Eigener Schlüssel (KMS) für MFA-Geheimnisse statt Ableitung aus `SESSION_SECRET`.
- `TRUSTED_PROXY_HOPS` muss zur realen Infrastruktur passen (Load Balancer = 1, CDN + Load Balancer = 2); in `docs/SECURITY_CHECKLIST.md` aufgenommen.
- Bei Redis-Ausfall lassen Rate Limits und die TOTP-Einmalprüfung Anfragen durch (protokolliert); Alarmierung darauf einrichten.
- Das MFA-Limit pro Konto kann eine Person, deren Passwort bekannt ist, für 15 Minuten am zweiten Faktor sperren (bewusster Zielkonflikt).

# Phase 3: neue Funktionen (26.11.2026)

Branch `claude/phase3-claimant-requests`. Interne Prüfung; kein externer Test.

## Umgesetzte Schutzmassnahmen

| Funktion | Schutz | Test |
|---|---|---|
| Rückfragen per E-Mail (F1) | Link-Token 32 Byte zufällig, nur als Hash gespeichert; Klartext versiegelt bis zum Versand, danach gelöscht; 14 Tage gültig; widerrufbar (auch der noch nicht versandte Brief wird storniert); ungültig bei geschlossenem/gelöschtem Fall, gelöschten Kundendaten oder gesperrtem Mandanten; Seite zeigt nur Fallnummer, Art, Datum und Nachrichten an den Kunden; `noindex`, `no-referrer`; CSRF, Rate Limit, Grössenprüfung, Upload-Prüfung wie für Mitarbeitende | Integration `claimant-and-members` (17), E2E `claimant-requests` (5) |
| Deaktivieren (F2) | Nur Admins; nicht sich selbst, nicht den letzten aktiven Admin; Zugang endet mit der nächsten Anfrage; Sitzungen enden, wenn kein anderer Mandant aktiv ist; nie angenommene Einladung wird nicht reaktiviert | Integration, E2E |
| API-Key-Ablauf (F3) | Laufzeit nur 30/90/180/365 Tage, serverseitig geprüft; abgelaufene Keys 401; fremde Keys nicht widerrufbar (404) | Integration `api-key-auth` (11), E2E `api-keys` (10) |
| Dokumentvorschau (F4) | Nur PDF/JPEG/PNG nach am Inhalt erkanntem Typ; `nosniff`, `no-store`, CSP ohne Skripte, `frame-ancestors 'none'`, Fotos in `sandbox`; gleiche Zugriffsregeln wie Download; als Vorschau protokolliert | E2E `document-preview` (6), Unit `middleware.test.ts` |

Während der Prüfung behoben: Deaktivierung beendete Sitzungen auch für andere
Mandanten; Reaktivierung machte nie angenommene Einladungen zu aktiven
Zugängen; E-Mail-Jobs suchten Datensätze ohne `tenantId`. Jeweils mit
Regressionstest, die Wirksamkeit per Mutationsprobe bestätigt.

## Reviews

- `/code-review` (high): 6 Befunde (2 wichtig, 4 Kleinigkeiten), alle behoben.
- Sicherheitsreview (Agent `claimai-security-reviewer`): keine Befunde mit
  Konfidenz ≥ 8. Ein Nebenbefund (Link nach Löschung der Kundendaten) wurde
  behoben.

## Offen

- Schlägt der Versand einer Rückfrage endgültig fehl, bleibt der versiegelte
  Token gespeichert (nur mit `SESSION_SECRET` lesbar) bis zum Widerruf.
- API-Keys von vor Phase 3 haben kein Ablaufdatum; die Oberfläche markiert
  sie («bitte ersetzen»). Ersetzen ist Sache der Mandanten.
- Antwort-Link im URL-Pfad: Zugriffsprotokolle von Load Balancer/CDN müssen
  den Pfad `/rueckfrage/` maskieren (`docs/SECURITY_CHECKLIST.md`).
- Vorschau über S3: Header des Buckets mit echter Infrastruktur prüfen.
