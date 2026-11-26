---
name: steward
description: Konventionen für Pull Requests im ClaimAI-Repository (Branches, CI-Checks, Merge, Umgang mit CI-Fehlern). Anwenden beim Erstellen, Überwachen und Mergen von PRs.
---

# PR-Konventionen ClaimAI

- **Branches:** `claude/<thema>` von `main`. Nie auf `main` direkt pushen,
  nie force-push, keine History-Umschreibung auf fremden Branches.
- **PR-Text:** Deutsch. Abschnitte: Worum es geht · Änderungen · Tests
  (tatsächlich ausgeführt, mit Zahlen) · Sicherheit (geprüfte Punkte) ·
  Offene Punkte / nicht enthalten.
- **Erforderliche Checks:** `dependency-audit`, `lint-typecheck-test`
  (Lint, Typecheck, Gitleaks, Unit/Integration, E2E dev + Produktions-RBAC,
  Build) und `docker-build` – je für `push` und `pull_request`, also sechs
  Check-Runs. Alle müssen grün sein.
- **Merge:** Methode `merge` (kein Squash), mit `expectedHeadSha` des
  geprüften Commits. Nur mergen, wenn die Auftraggeberin Mergen freigegeben
  hat. `deploy.yml` läuft ohne AWS-Rolle nicht – das ist gewollt.
- **CI rot:** Ursache finden und beheben. «Flaky» ist keine Ursache; höchstens
  ein Re-Run. Nie Tests überspringen, deaktivieren oder abschwächen.
- **Lockfile:** wird mit npm 11 gepflegt (`npx -y npm@11 install …`).
- **Migrationen:** additiv; Zeitstempel-Ordner `prisma/migrations/<YYYYMMDDHHMMSS>_<name>`.
