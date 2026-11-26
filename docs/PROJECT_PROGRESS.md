# ClaimAI – Projektfortschritt (Master-Auftrag Phase 1–9)

Diese Datei hält fest, wo die Arbeit steht, damit sie nach einer
Unterbrechung ohne Wiederholung fortgesetzt werden kann. Nur tatsächlich
ausgeführte Prüfungen werden eingetragen.

## Status der Phasen

| Phase | Inhalt | Branch / PR | Status |
|---|---|---|---|
| 1 | Bestandsaufnahme, Claude-Code-Workflow | PR #19 | gemergt (`a5ae347`) |
| 2 | Security-Audit, 12 Befunde | `claude/phase2-security`, PR #20 | lokal vollständig geprüft; CI auf `dc6f50a` läuft; Merge nach grüner CI |
| 3 | Funktionalität: Rückfragen, Deaktivierung, API-Key-Ablauf, Dokumentvorschau | `claude/phase3-claimant-requests` | in Arbeit |
| 4 | UI/UX | – | offen |
| 5 | Testabdeckung, Mutationstests, Testmatrix | – | offen |
| 6 | Datenschutz/Compliance-Dokumentation | – | offen |
| 7 | Produktionsvorbereitung | – | offen |
| 8 | Verkaufsunterlagen, Demo | – | offen |
| 9 | Gesamtprüfung, Abschlussbericht | – | offen |

## Fortsetzung

Aktueller Arbeitsbranch: `claude/phase3-claimant-requests` (enthält Phase 2).

Phase 3 – erledigt:
- F1 Rückfragen per E-Mail mit befristetem Antwort-Link (`ClaimantRequest`, `/rueckfrage/[token]`)
- F2 Mitarbeitende deaktivieren/reaktivieren (Sitzungen enden sofort)
- F3 API-Key-Ablauf (30/90/180/365 Tage), serverseitige Laufzeitprüfung, Widerruf fremder Keys → 404, Integrationstests
- F4 Dokumentvorschau (`?preview=1`, nur PDF/JPEG/PNG)

Phase 3 – offen:
- E2E für API-Key-Ablauf ausführen (Tests in `e2e/api-keys.spec.ts` ergänzt)
- Tests für Vorschau, Rückfragen (inkl. E-Mail und Antwortseite) und Deaktivierung
- Mandanten-/Rollenmatrix der neuen Routen, volle Tests, Reviews, PR

## Umgebung

- Prüfungen gegen frisch migrierte Datenbanken (`createdb`, `prisma migrate deploy`),
  Befehle siehe `CLAUDE.md` und `.claude/skills/claimai-workflow/`.
- Keine echten KI-Aufrufe, keine Deployments, nur synthetische Daten.
