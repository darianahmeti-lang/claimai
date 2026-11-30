# Bestandsaufnahme ClaimAI (Stand 26.11.2026, main `331a3c2`)

Ergebnis von Phase 1 des Entwicklungsauftrags «vor echter KI-Integration».
Die Befunde wurden durch Lesen des Codes ermittelt; die Behebung und die
Tests dazu folgen in eigenen Pull Requests (Status jeweils unten).

## 1. Architektur im Überblick

| Bereich | Umsetzung | Einschätzung |
|---|---|---|
| Frontend/Backend | Next.js 16 App Router, React 19, Route Handlers als dünne Schicht über `src/services` | klar geschichtet (`docs/ARCHITECTURE.md`) |
| Datenbank | PostgreSQL 16, Prisma 6, 10 additive Migrationen (Korrektur Phase 9: ursprünglich «40+» notiert; heute 12) | Mandanten-ID auf allen Fachtabellen, Indizes vorhanden |
| Hintergrundjobs | BullMQ/Redis, eigener Worker-Prozess: Scan, Extraktion, KI, E-Mail, Webhooks, Export, Aufbewahrung | sauber getrennt, Wiederholungen eingebaut |
| Auth | Sitzungen in der DB (Token-Hash), Argon2id, TOTP-MFA mit Pflicht für Admins, OIDC-SSO je Mandant, Einladungen statt Selbstregistrierung | solide Basis |
| Rollen | `TENANT_ADMIN`, `MANAGER`, `CLAIMS_AGENT`, `AUDITOR`, `VIEWER`, `CUSTOMER`; Super-Admin global | Prüfung je Route mit `requireRole` – fehleranfällig, siehe Befunde |
| Mandantentrennung | `requireTenantContext()` leitet den Mandanten aus Sitzung + Mitgliedschaft ab; Services filtern mit `tenantId` | Prinzip gut, einzelne Lücken |
| KI | Provider-Abstraktion (OpenAI, Anthropic, Mock), Belegprüfung, Regeln, Leitplanken (`docs/AI.md`) | stark abgesichert, echter Provider ungetestet |
| Dokumente | Typprüfung über Dateiinhalt, Malware-Scan (Mock/ClamAV), S3 mit signierten URLs, SHA-256 | gut; Vorschau fehlt |
| Webhooks | HMAC-signiert, SSRF-Schutz mit DNS-Pinning, keine Redirects, Zustellprotokoll, Wiederholung | gut |
| API-Keys | Nur lesend, gehasht, Präfix, Widerruf, Rate Limit | Ablaufdatum und Berechtigungsstufen fehlen |
| CI/CD | Lint, Typecheck, Gitleaks, Unit/Integration, E2E (dev + Produktionsbuild), npm audit, Docker-Build; Deploy nur mit AWS-Rolle | umfassend |
| Infrastruktur | Docker (Web + Worker), Terraform-Beispiel AWS (ECS, CloudWatch, IAM), Cloudflare-WAF-Regeln | Vorlage, nicht produktiv eingesetzt |
| Doku | Architektur, API, Sicherheit, Threat Model, Backup/DR, Runbook, Datenschutz-Vorlagen | umfangreich, teils veraltet (siehe 4) |

## 2. Sicherheitsbefunde (vorläufig, Prüfung in Phase 2)

| # | Schwere | Befund | Ort |
|---|---|---|---|
| S1 | **Kritisch** | Ein Mandanten-Admin kann über `POST /api/v1/privacy/delete` Fälle, Kunden und Dokumente **anderer Mandanten** löschen (soft delete): die Ziel-ID wird nicht auf den eigenen Mandanten geprüft. | `src/services/privacy-service.ts` |
| S2 | Hoch | Ein Kunde (Rolle `CUSTOMER`) erhält auf der Falldetailseite und über `GET /api/v1/claims/:id` den kompletten Fall: interne Notizen (nur in der API gefiltert, in der Seite nicht), KI-Analysen inkl. Betrugsverdacht, Regelergebnisse, Reserven, Statusverlauf mit Begründungen und Namen/E-Mails der Mitarbeitenden. | `src/app/app/claims/[id]/page.tsx`, `src/app/api/v1/claims/[id]/route.ts` |
| S3 | Hoch | Nur-Lese-Rollen (`AUDITOR`, `VIEWER`) können Dokumente hochladen und Nachrichten an Meldende senden. | `claims/[id]/documents`, `claims/[id]/messages` |
| S4 | Hoch | Der MFA-Code lässt sich mit gefälschtem `X-Forwarded-For` unbegrenzt raten (Rate Limit nur je IP+Benutzer, IP stammt aus dem ersten, vom Client steuerbaren Header-Eintrag). Gilt auch für alle anderen IP-basierten Limits. | `src/security/rate-limit.ts`, `auth/mfa/verify` |
| S5 | Mittel | CSRF-Ausnahme für jeden Pfad mit `/webhooks/`: betrifft auch Löschen, Test und Neuzustellung von Mandanten-Webhooks (gemildert durch `SameSite=Lax`). | `src/middleware.ts` |
| S6 | Mittel | Upload-Route liest den ganzen Multipart-Body, bevor die Grösse geprüft wird (Speicher-DoS). | `claims/[id]/documents` |
| S7 | Mittel | Kein Leerlauf-Timeout für Sitzungen (nur absolute 12 h). | `src/security/session.ts` |
| S8 | Mittel | Ein Admin kann sich selbst die Admin-Rolle entziehen (Mandant ohne Admin); Rollen von `CUSTOMER`-Mitgliedschaften lassen sich zu Mitarbeiterrollen ändern; Benutzer können nicht deaktiviert werden. | `tenant-service.ts`, `tenant/users` |
| S9 | Niedrig | TOTP-Codes können innerhalb ihres Zeitfensters mehrfach verwendet werden. | `auth-service.ts` |
| S10 | Niedrig | Bei Redis-Ausfall lässt der Rate Limiter alles durch, ohne zu protokollieren. | `rate-limit.ts` |
| S11 | Niedrig | Nach einer Passwortzurücksetzung bleiben andere offene Reset-Links gültig. | `auth-service.ts` |
| S12 | Niedrig | Fälle können Nicht-Mitarbeitenden (z. B. `VIEWER`, `CUSTOMER`) zugewiesen werden; KI-Entscheid kann mehrfach überschrieben werden; Freitext `reason` ohne Längenlimit; `X-Powered-By`-Header aktiv. | diverse |

## 3. Fehlende Funktionen (für einen Versicherungspiloten)

| # | Bereich | Lücke |
|---|---|---|
| F1 | Rückfragen | Eine Nachricht «an Kunde» erreicht die meldende Person nicht: Meldende haben kein Konto, und es wird keine E-Mail versendet. Es fehlt ein sicherer, befristeter Antwort- und Upload-Link. |
| F2 | Benutzerverwaltung | Kein Deaktivieren/Entfernen von Mitarbeitenden (Offboarding), keine Übersicht offener Einladungen. |
| F3 | API-Keys | Kein Ablaufdatum, keine Anzeige der Berechtigung, Erstellung ohne Ziel-ID im Audit. |
| F4 | Dokumente | Keine Vorschau im Browser (nur Download). |
| F5 | Fallliste | Filter und Suche begrenzt (Status, Text); keine Filter nach Zuweisung/Priorität/KI-Empfehlung. |

## 4. Technische Schulden und unnötige Komplexität

- Rollenprüfungen sind in jeder Route einzeln geschrieben; eine zentrale Policy (wer darf was) fehlt – Ursache von S3.
- Kundensicht und Mitarbeitersicht teilen dieselbe Datenabfrage (`getClaimForTenant`) – Ursache von S2.
- Öffentliche Seiten `/register` und «Organisation erstellen» passen nicht mehr zum Einladungsmodell.
- MFA-Geheimnisse sind mit einem aus `SESSION_SECRET` abgeleiteten Schlüssel verschlüsselt; ein eigener Schlüssel wäre sauberer (Betriebsentscheid, siehe Phase 7).
- Teile der Doku beschreiben noch v1-Konzepte (`docs/ARCHITECTURE.md`: «prompts + output schema»).
- Fehlermeldungen der Upload-Validierung sind englisch, die Oberfläche deutsch.

## 5. Werkzeuge in dieser Umgebung

| Werkzeug | Status |
|---|---|
| Context7 | verbunden (Connector) |
| GitHub | verbunden (Connector), Schreibzugriff auf das Repository |
| Playwright | Bibliothek und Chromium im Projekt; Plugin nicht aktiv |
| Security Guidance | Plugin in Cloud-Sitzungen nicht aktiv → `/security-review` |
| PR Review Toolkit | Plugin in Cloud-Sitzungen nicht aktiv → `/code-review`, `/simplify` |
| Sentry | Connector verbunden; ClaimAI sendet keine Daten an Sentry |

Der verbindliche Ablauf steht in `CLAUDE.md` und `.claude/skills/claimai-workflow/`.

## 6. Status der Behebung

- Phase 2: S1–S12 behoben, siehe `docs/SECURITY_AUDIT.md` (PR #20, Merge `e3393aa`).
- Phase 3: F1–F4 umgesetzt, siehe `docs/PROJECT_PROGRESS.md`:
  - F1 Rückfragen per E-Mail mit befristetem Antwort- und Upload-Link (14 Tage, widerrufbar, ohne Konto).
  - F2 Mitarbeitende deaktivieren und reaktivieren; Einladungen verfallen dabei.
  - F3 API-Keys mit Ablaufdatum (30/90/180/365 Tage), Hinweis auf baldigen Ablauf, Berechtigung «nur lesen» angezeigt, Ziel-ID im Audit.
  - F4 Dokumentvorschau im Browser für PDF/JPEG/PNG mit eigener CSP.
  - F5 (Filter der Fallliste) gehört zu Phase 4 (Oberfläche).
- Phase 4: Oberfläche überarbeitet (mobil, Tastatur, Screenreader, deutsche
  Bezeichnungen, Fallliste mit Filtern und Blättern = F5), Konventionen in
  `docs/UI_GUIDELINES.md`.
