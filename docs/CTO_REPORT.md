# CTO-Bericht ClaimAI

Stand 11.12.2026. `main` = `1e015cf` (PR #41); PR #42 (gestufte Extraktion,
dieser Bericht) wird nach grüner CI gemergt. Nur synthetische Daten, kein
Deployment (der Deploy-Workflow überspringt alle Deploy-Schritte, solange keine
AWS-Rolle konfiguriert ist; ein Push auf `main` ist ein CI-Lauf).

## 1. Statusübersicht

Reifestufen: **Entwickelt** → **Lokal getestet** → **CI-geprüft** (in `main`,
CI grün) → In Staging getestet → Produktiv deployed → Von echten Pilotkunden
validiert. Die letzten drei Stufen erreicht heute **keine** Funktion: es gibt
weder Staging noch Produktion noch Pilotkunden.

| Funktion (Rechnungsprüfungsprozess) | Entwickelt | Lokal getestet | CI-geprüft (`main`) |
|---|---|---|---|
| 1. Sicherer Upload (Typprüfung, Malware-Scan, Mandant) | ja | ja | ja |
| 2. Dokumenttyp erkennen (Rechnung, Offerte, …) | ja (KI) | ja | ja |
| 3./4. Rechnungsdaten extrahieren, jede Angabe mit Fundstelle | ja | ja | ja |
| 5. Positionen, Mengen, Einzelpreise | ja | ja | ja |
| 6. Positionen und Totale nachrechnen (Rappen, ohne KI) | ja | ja | ja |
| 7. Schweizer MWST (versionierte Sätze, auch ohne gedruckte Zwischensumme) | ja | ja | ja |
| 8. QR-Code aus PDF/Scan/Foto lesen und mit dem Druck abgleichen | ja | ja | ja (#40) |
| 9. Doppelte Rechnungen über Fälle (Text und QR-Code, auch Fotos) | ja | ja | ja (#35, #40) |
| 10. Offerte ↔ Schlussrechnung | ja | ja | ja |
| 11. Befunde nachvollziehbar (erwartet/ausgewiesen/Fundstelle) | ja | ja | ja |
| 12. Befunde einzeln bestätigen/verwerfen | ja | ja | ja (#37) |
| 13. Prüfbericht (Druck/PDF über den Browser) | ja | ja | ja (#36) |
| Prüfqualität je Regel | ja | ja | ja (#38) |
| Status nach Nachreichen von Belegen | ja | ja | ja (#41) |
| PDF-Rendering mit fester Breite (Schutz vor Riesenseiten) | ja | ja | ja (#41) |
| **Gestufte Extraktion in der Analyse** (Haiku → Sonnet, Scans → Sonnet) | ja | ja (Test-Extraktoren; Modelle live gemessen) | PR #42 |

Der ganze Prozess 1–13 ist als **ein** E2E-Test abgedeckt
(`e2e/invoice-audit-flow.spec.ts`): Upload über die Oberfläche → QR-Code beim
Upload gelesen → Analyse → QR-Konto weicht ab → «An Fachstelle übergeben» →
Nachrechnen, Offertenvergleich → Befunde bestätigen/verwerfen → Prüfbericht →
dieselbe Rechnung als Handyfoto in einem zweiten Fall als Duplikat erkannt.

## 2. Integrierte PRs (10.12.2026)

| PR | Inhalt | Merge-Commit |
|---|---|---|
| #29 | Anthropic-Kompatibilität (Schema-Grenzen, Formularzitate) | `f2087b2` |
| #31 | Werte in Originalsprache, widerspruchsfreie Testdaten | `81d0720` |
| #32 | Deterministische Rechnungs-Prüf-Engine | `3ada1f6` |
| #33 | Rechnungs-Benchmark, QR ↔ Druck | `4fea7a2` |
| #34 | Rechnungsprüfung in der KI-Analyse | `abb4d3e` |
| #35 | Doppelte Rechnungen über Fälle | `511bd12` |
| #36 | Prüfbericht, MWST ohne Zwischensumme | `ea82f2b` |
| #37 | Befunde bestätigen/verwerfen | `c693cec` |
| #38 | Prüfqualität | `aba1eb5` |
| #39 | Modellvergleich Sonnet/Haiku | `cbce29f` |
| #40 | QR-Code echter Rechnungen, Duplikate über QR, Datenschutz-Fix | `29c68c2` |
| #41 | Audit-Korrekturen (Status, PDF-Rendering), CTO-Bericht, Strategie | `1e015cf` |
| #42 | Gestufte Extraktion in der Analyse, Live-Test schwierige Rechnungen | nach CI |

Vorgehen: Reihenfolge lokal simuliert (Ergebnis bitgleich mit dem geprüften
Stand von #39), Basis je PR auf `main`, Merge-Commit nur auf den geprüften
Commit. Bei #34 meldete GitHub einen Konflikt (zwei Merge-Basen); `main` wurde
per Merge-Commit in den Branch geholt, CI abgewartet. #30 war ein Doppel von
#31 und wurde mit Hinweis geschlossen. CI auf `main` nach #39 und #40 grün.

## 3. Tests (lokal, Stand PR #42)

| Prüfung | Ergebnis |
|---|---|
| Unit + Integration | 709/709 (neu: Pipeline mit Extraktion, Job mit Test-Extraktoren) |
| Sicherheits-Mutationstests | 70/70 |
| E2E (Playwright, ganzes Paket) | 122/122 |
| Migrationen auf leerer Datenbank | 15/15, kein Drift zum Schema |
| Typecheck / Lint | ok / 0 Fehler (8 bestehende Warnungen) |
| Produktionsbuild | ok |
| Rechnungs-Benchmark (36 Fälle, Regeln) | Precision/Recall 100 %, 0 Fehlalarme |

## 4. KI-Genauigkeit und Kosten pro Rechnung

Live gemessen, nur Extraktion, gleiche Einstellungen (Effort medium,
max_tokens 10'000), synthetische Dokumente; Bericht
`docs/INVOICE_EXTRACTION_MODEL_COMPARISON.md`:

| | Sonnet 5.5 | Haiku 5.5 | gestuft |
|---|---|---|---|
| 10.12., 36 saubere Text-PDFs: Werte richtig | 726/726 | 726/726 | – |
| 11.12., 18 schwierige Text-Layouts: Werte richtig | 363/363 | 363/363 | 363/363 (Haiku 18/18) |
| 11.12., 6 Scans ohne Textebene: Werte richtig | 90/90 | 89/90 | 90/90 (Sonnet) |
| falsch / erfunden (alle Läufe) | 0 / 0 | 0 / 0 | 0 / 0 |
| Kosten pro Fall, Text | USD 0.012 | USD 0.0009 | USD 0.0009 |
| Kosten pro Fall, Scan | USD 0.015 | USD 0.0010 | USD 0.015 |
| Latenz p50 / p95 (11.12.) | 4.0 / 6.3 s | 5.1 / 7.0 s | 5.1 / 7.0 s |

Entscheid und Umsetzung (PR #42): Haiku liest Rechnungen mit Textebene;
Sonnet nur, wenn ClaimAIs Prüfungen Haikus Antwort nicht bestätigen, und
direkt bei Scans/Fotos. Volle Analyse (Zusammenfassung, Befunde,
Antwortentwurf) mit Sonnet: ca. USD 0.05 pro Fall; die gestufte Extraktion
kommt heute **dazu** (ca. USD 0.001 Text, 0.015 Scan), weil das Hauptmodell
noch selbst Positionen liest. Diese Doppelarbeit zu streichen senkt die
Kosten, braucht aber einen neuen Live-Test (neue Budgetfreigabe).
Ausgegeben für KI-Tests insgesamt: ca. USD 1.75 (9.12.) + 0.47 (10.12.) +
0.34 (11.12., Freigabe USD 1.00) = **ca. USD 2.56**.

## 5. Performance

- Prüf-Engine: 36 Fälle in ca. 20 ms (ohne KI).
- QR-Code lesen: ca. 0.25–0.5 s pro PDF-Seite, im Extraktions-Job (asynchron).
- PDF-Seiten werden mit fester Breite gerendert (900 px für die KI, 1200/1800
  px für den QR-Code), unabhängig von der deklarierten Seitengrösse.

## 6. Sicherheit und Datenschutz

Im Audit nach der Integration gefunden und behoben:
1. **Begründungen beim Verwerfen eines Befunds** blieben beim endgültigen
   Löschen eines Falls im Audit-Log (#40, Mutation D18).
2. **PDF mit Riesenseite** konnte beim Rendern den Worker für alle Mandanten
   stilllegen (#41).
3. **Fall blieb auf «Info benötigt»** nach Nachreichen der Belege und fehlte
   damit in der Prüf-Warteschlange (#41).

Geprüft ohne Befund: Mandantentrennung der neuen Abfragen (Mutationen R1–R3,
Q1–Q2, I1–I3), Rollen (Kunde/Viewer/fremder Mandant 404/403 auf Bericht,
Prüfqualität, Bewertung), CSRF für alle neuen POST-Routen (Middleware),
QR-Inhalt nur für Mitarbeitende, in Logs geschwärzt.
Offen: externer Penetrationstest; Datenstandort der KI (heute «global»).

## 7. Offene Probleme

- Gestufte Extraktion: mit Test-Extraktoren geprüft, in der laufenden
  Anwendung noch nie mit echtem API-Schlüssel ausgeführt (kein Staging).
- Gescannte Rechnungen ohne Textebene: QR-Code wird gelesen, Positionen werden
  aber nicht nachgerechnet (Werte aus Bildern sind nicht gegen Text prüfbar).
- Nur ein MWST-Satz pro Rechnung im Extraktionsschema; Rabatte und
  Teilrechnungen nicht speziell behandelt.
- QR-Rechnung/Swico nicht gegen die offiziellen SIX/Swico-Testfälle geprüft.
- Lokale E2E-Läufe: Der Rate-Limiter (5 Einladungen/15 min pro IP) zählt im
  Speicher des Dev-Servers; bei vielen Läufen Server neu starten.

## 8. Kommerzielles Potenzial (Einschätzung, nicht gemessen)

Siehe `docs/sales/STRATEGIE_RECHNUNGSPRUEFUNG.md`. Kern: deterministische,
Schweiz-spezifische Rechnungsprüfung mit Fundstellen; Schutz vor
umgeleiteten Zahlungen und Doppelabrechnung; Kosten pro Rechnung unter einem
Rappen (Haiku) → Preis pro Rechnung plus Plattformgebühr mit hoher Marge.
Keine Kunden, keine gemessenen Einsparungen – erst im Pilot belegbar.

## 9. Abstand zum ersten zahlenden Kunden

Technisch vorführbar ist der ganze Prüfprozess (Demo und E2E). Es fehlen:
Staging/Produktion auf AWS (vorbereitet, nicht freigegeben, kostenpflichtig),
ein Pilotpartner mit anonymisierten Rechnungen, Messung an echten Rechnungen,
geklärter Datenstandort der KI und ein unabhängiger Sicherheitstest.
Einschätzung: kein Kunde ohne Pilot; ein Pilot setzt mindestens Staging und
Datenstandort voraus.

## 10. Nächste Schritte (priorisiert)

- **P0:** #42 mergen und `main`-CI prüfen; Phase-A-Audit fortsetzen
  (neue Code-Pfade der Extraktion, Fehlerfälle).
- **P1:** Rechnungsprüfung ausbauen – mehrere MWST-Sätze pro Rechnung,
  Rabatte, Gutschriften, Teil-/Schlussrechnung, wiederkehrende Rechnungen
  vs. Duplikate; zentrale Validierungsschicht für KI-Antworten; Benchmark
  dauerhaft in CI (ohne Kosten, Simulation).
- **P2:** AWS-Inventar und Staging-Plan mit Kostenübersicht (zur Freigabe),
  OIDC-Deploy, Runbooks, Monitoring.
- **P3:** Pilotprogramm und KPIs, Kostenmodell (Annahmen vs. gemessen),
  Verkaufsunterlagen mit Reifestufen; Hauptprompt ohne Positionen
  (Kostensenkung, braucht Budgetfreigabe).

## 11. Übergabe für die nächste Sitzung

- Arbeit auf Feature-Branches, PR gegen `main`, Merge-Commits (keine Squash),
  nichts mit Force-Push. GitHub nur über `gh api` (REST).
- Lokal: `service postgresql start; redis-server --daemonize yes`; Postgres-
  Passwort `postgres` setzen; Tests `npx dotenv -e .env.test -- npx vitest run`,
  Mutationen `npm run test:mutation` (braucht sauberen Arbeitsbaum),
  E2E mit laufendem Worker (`npx tsx scripts/worker.ts`) und
  `npx playwright test`. `.env.test` enthält Werte mit Leerzeichen – beim
  `source` die LEGAL_*-Variablen separat setzen.
- Gestufte Extraktion: `AI_INVOICE_EXTRACTION=tiered|off`, `AI_EXTRACTION_MODEL`,
  `AI_EXTRACTION_FALLBACK_MODEL`; nur mit `AI_PROVIDER=anthropic` und Schlüssel
  aktiv. Tests ersetzen die Extraktoren über `setInvoiceExtractionTiersForTests`.
- Benchmarks: `npm run invoice:benchmark [-- --provider mock]`,
  `npm run invoice:extraction-compare -- --dry-run` (ohne Kosten).
- Lockfile nur minimal ändern (lokales npm 10 entfernt `libc`-Felder).
