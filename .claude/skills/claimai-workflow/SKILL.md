---
name: claimai-workflow
description: Verbindlicher Entwicklungsablauf für jede Code-Änderung an ClaimAI (Planung, Umsetzung, Tests, Sicherheits- und Code-Review, Pull Request). Verwenden, sobald eine Aufgabe Code, Datenbankschema, Konfiguration oder Doku im ClaimAI-Repository ändert.
---

# ClaimAI-Entwicklungsablauf

Ziel: Jede Änderung ist geplant, getestet, geprüft und dokumentiert, bevor sie
nach `main` geht. Nur tatsächlich ausgeführte Prüfungen werden berichtet.

## 1. Planen

- Branch: `git checkout -b claude/<thema>` von aktuellem `origin/main`.
- Betroffene Dateien lesen, nicht raten. Für jede verwendete Bibliotheks-API
  (Next.js 16, Prisma 6, Zod 4, BullMQ, Playwright) aktuelle Doku holen:
  Context7 (`resolve-library-id` → `query-docs`) und für Next.js zusätzlich
  `node_modules/next/dist/docs/`.
- Klären: Ist die Änderung sicherheitsrelevant? (Auth, Rollen, Mandanten,
  Uploads, Webhooks, API-Keys, KI-Eingaben/-Ausgaben, personenbezogene Daten,
  Logs) → Schritt 4 ist Pflicht.
- Bei Schemaänderungen: nur additive Migrationen, keine Änderung an
  Bestandsdaten ohne Freigabe.

## 2. Umsetzen

- Route Handler bleiben dünn; Logik in `src/services` bzw. `src/domain`.
- Mandant immer aus `requireTenantContext()`/API-Key; jede Abfrage mit
  `tenantId`, auch Updates/Deletes per ID (erst `findFirst({ id, tenantId })`).
- Rollen über `requireRole` mit expliziter Liste; Nur-Lese-Rollen
  (`AUDITOR`, `VIEWER`) und `CUSTOMER` nie in schreibende Aktionen aufnehmen.
- Kundensicht (`CUSTOMER`) bekommt nur explizit freigegebene Felder.
- Neue sicherheitsrelevante Aktionen ins Audit-Log (ohne Freitext des
  Meldenden, ohne Secrets).
- Benutzertexte auf Deutsch (Schweiz), Fehlermeldungen ohne interne Details.
- Keine Secrets, keine echten Personendaten, keine Aufrufe an echte KI.

## 3. Testen

Neue Logik bekommt Tests; ein behobener Fehler einen Regressionstest.

```bash
npm run typecheck
npm run lint                       # 0 Fehler; Warnungen nicht vermehren
npm test                           # Postgres + Redis müssen laufen
E2E_SKIP_WEBSERVER=1 npx dotenv -e .env.test -- npx playwright test --trace off --reporter=line
env -u NODE_ENV DATABASE_URL=postgresql://build:build@localhost:5432/build REDIS_URL=redis://localhost:6379 \
  SESSION_SECRET=build-time-placeholder-0000000000 CSRF_SECRET=build-time-placeholder-0000000000 npm run build
```

Migrationen gegen das Schema prüfen (Shadow-DB):
`createdb claimai_shadow_check`, dann
`npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <url>`
→ erwartet «No difference detected», danach `dropdb claimai_shadow_check`.

Für Oberflächenänderungen: Playwright-Test plus Screenshot ansehen
(`page.screenshot`, deviceScaleFactor 1 für eigene Prüfung).

## 4. Sicherheitsprüfung (bei sicherheitsrelevanten Änderungen)

- Checkliste im Skill `claimai-security-check` durchgehen.
- `/security-review` ausführen; ist das Plugin «Security Guidance» aktiv,
  zusätzlich dessen Hinweise beachten.
- Optional den Agenten `claimai-security-reviewer` auf den Diff ansetzen.

## 5. Review vor dem Pull Request

- `/code-review` auf den Diff (mit «PR Review Toolkit», falls aktiv,
  zusätzlich `/review-pr`). Befunde beheben oder begründet ablehnen.
- `/simplify`, wenn die Änderung gross ist oder Doppelungen entstanden sind.
- Diff selbst kritisch lesen: Was würde CI ablehnen? Was fehlt im Test?

## 6. Pull Request und Abschluss

- Commit mit aussagekräftiger Nachricht, Push auf den eigenen Branch.
- PR nach `main` mit: Zweck, Änderungen, Tests (tatsächliche Zahlen),
  offene Punkte. Konventionen: Skill `steward`.
- CI beobachten, Fehler an der Ursache beheben. Mergen nur bei grüner CI und
  wenn die Auftraggeberin das Mergen freigegeben hat.
- `docs/` aktualisieren, wenn sich Verhalten, Konfiguration oder Risiken
  ändern; Befundstatus in `docs/ASSESSMENT.md` nachführen.
