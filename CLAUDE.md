@AGENTS.md

# ClaimAI – Arbeitsregeln für Claude Code

B2B-SaaS für Schweizer Sachversicherungen: Schadenmeldungen erfassen,
Dokumente prüfen, KI-gestützte Vorprüfung, Bearbeitung durch Menschen.
Antworten an die Auftraggeberin auf Deutsch (Schweizer Schreibweise, «ss»).

## Unverrückbare Regeln

- **Die KI entscheidet nie.** Kein Code darf einen Schaden automatisch
  genehmigen, ablehnen oder auszahlen. KI-Empfehlungen sind nächste Schritte
  für Menschen (`docs/AI.md`).
- **Mandantentrennung zuerst.** Der Mandant kommt immer aus
  `requireTenantContext()` (oder dem API-Key), nie aus Request-Daten. Jede
  Prisma-Abfrage auf mandantengebundene Daten filtert mit `tenantId` – auch
  bei Abfragen per ID.
- **Nur synthetische Daten** in Tests, Seeds, Demos und Benchmarks. Keine
  echten Kundendaten, keine Secrets im Repository, kein `.env` committen.
- **Keine Aufrufe an OpenAI/Anthropic** ohne ausdrückliche Freigabe; Tests
  laufen mit `AI_PROVIDER=mock`.
- **Kein Deployment**, keine kostenpflichtigen Dienste, keine Kontakte zu
  Kunden. Keine Behauptungen zu Zertifizierungen (ISO 27001, SOC 2,
  DSG-Konformität), Kunden, Schweizer Hosting oder ROI-Zahlen.
- **Keine erfundenen Ergebnisse.** Nur berichten, was tatsächlich gelaufen ist.

## Ablauf für jede Änderung

Der vollständige Ablauf steht im Skill `.claude/skills/claimai-workflow/`.
Kurzfassung:

1. Eigenen Branch `claude/<thema>` von `main` anlegen.
2. Code lesen; bei Bibliotheks-APIs **Context7** und
   `node_modules/next/dist/docs/` nutzen (diese Next.js-Version weicht von
   älterem Wissen ab).
3. Umsetzen mit Tests (Unit/Integration in `src/**/*.test.ts`, E2E in `e2e/`).
4. Sicherheitsrelevantes (Auth, Rollen, Mandanten, Uploads, Webhooks,
   API-Keys, KI-Eingaben/-Ausgaben, Datenschutz): Checkliste im Skill
   `claimai-security-check` und **`/security-review`**.
5. Lokal prüfen: `npm run typecheck`, `npm run lint`, `npm test`, E2E,
   `npm run build`, Migrationsprüfung.
6. Vor dem Pull Request **`/code-review`** (und `/simplify`, wenn sinnvoll);
   Befunde beheben.
7. PR nach `main`, CI beobachten, erst bei grüner CI mergen. Konventionen im
   Skill `steward`.

Plugins «Security Guidance», «PR Review Toolkit» und «Playwright» sind in
Cloud-Sitzungen derzeit **nicht aktiv**; dann gelten die eingebauten
Alternativen oben. Sind sie aktiv, werden sie zusätzlich genutzt.

## Befehle

```bash
npx -y npm@11 ci && npx prisma generate      # Abhängigkeiten (Lockfile stammt von npm 11)
service postgresql start; redis-server --daemonize yes
npx dotenv -e .env.test -- npx prisma migrate deploy
npm run typecheck && npm run lint && npm test
NODE_ENV=development npx dotenv -e .env.test -- npx next dev -p 3000   # App
npx dotenv -e .env.test -- npx tsx scripts/worker.ts                   # Worker
E2E_SKIP_WEBSERVER=1 npx dotenv -e .env.test -- npx playwright test --trace off
npm run ai:benchmark                                                   # KI-Benchmark (Mock)
```

Rate-Limits nach vielen E2E-Läufen leeren:
`redis-cli --scan --pattern 'rl:*' | xargs -r redis-cli del`.
Veraltete Typen nach Branchwechsel: `rm -rf .next/types .next/dev/types`.

## Wo was liegt

- `src/app/api/v1/**` Route Handler (dünn) → `src/services/**` Logik →
  Prisma. Reine Fachlogik in `src/domain/**`.
- Auth/Mandant: `src/server/tenant-context.ts`, `src/security/session.ts`,
  `src/server/api-key-auth.ts`, `src/middleware.ts` (CSP, CSRF, CORS).
- KI: `src/ai/**`, Doku `docs/AI.md`, Benchmark `docs/AI_BENCHMARK.md`.
- Befunde und offene Punkte: `docs/ASSESSMENT.md`.
