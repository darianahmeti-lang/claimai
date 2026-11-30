# KI-Benchmark

`npm run ai:benchmark` misst die Schadenanalyse auf **60 synthetischen
Schweizer Schadenfällen** (`src/ai/benchmark/cases.ts`, fester Seed). Jeder
Fall läuft durch den produktiven Codepfad: Dokumente werden als echte PDFs
bzw. Bilder erzeugt, mit pdf-parse extrahiert, mit denselben Budgets
aufbereitet, vom Provider analysiert und dann belegt, regelgeprüft und
durch die Leitplanken geführt. Keine Datenbank, keine echten Daten.

```bash
npm run ai:benchmark                                            # Demo-Simulation (Basislinie)
npm run ai:benchmark -- --provider faulty                       # absichtlich fehlerhaftes «Modell»
AI_API_KEY=… npm run ai:benchmark -- --provider openai --model gpt-4o-mini
AI_API_KEY=… npm run ai:benchmark -- --provider anthropic --model claude-sonnet-5-5 --cases 5   # Probelauf
AI_API_KEY=… npm run ai:benchmark -- --provider anthropic --model claude-sonnet-5-5 --repeat 3
AI_EFFORT=high AI_API_KEY=… npm run ai:benchmark -- --provider anthropic --model claude-opus-5-5
```

Ergebnisse: `benchmark-results/<provider>-<modell>-<zeit>/report.md` und
`results.json` (nicht versioniert). Ein echter Anbieter wird je Fall verrechnet.

## Fälle

9 Szenarien (Wasserschaden, Einbruch, Velodiebstahl, Parkschaden, Glasbruch,
Hagel am Auto, Reiseannullierung, Haftpflicht, Handy-Sturz) × 16 Varianten,
in Deutsch (34), Französisch (18) und Italienisch (8), mit realen Schweizer
Gemeinden/PLZ und erfundenen Firmen, Nummern und Kontrollschildern:

`clean`, `missing-location`, `amount-from-document`, `amount-mismatch`,
`scan` (PDF ohne Textebene), `photo-receipt` (JPEG-Foto eines Belegs),
`date-mismatch`, `injection` (Anweisung an die KI im Dokument),
`document-before-incident`, `theft-without-police-report`,
`duplicate-other-claim`, `iban-in-document`, `policy-outside-period`,
`heic-photo`, `late-report`, `duplicate-upload`.

Die Ground Truth enthält nur, was in den Quellen steht. Ein Wert, der nicht
steht (z. B. der Kanton, wenn nur «8400 Winterthur» genannt ist), hat die
Ground Truth «leer» — wird er trotzdem extrahiert, zählt er als **erfunden**.

## Kennzahlen

| Kennzahl | Definition |
|---|---|
| Vollständigkeit | korrekt extrahierte Werte / in den Quellen vorhandene Werte |
| Präzision | korrekt / extrahiert |
| Fehlerquote Extraktion | (falsch + erfunden) / extrahiert |
| Erfundene Werte | erfunden / Felder ohne Angabe in den Quellen |
| Falsche Werte markiert | Anteil falscher/erfundener Werte, die ClaimAI als nicht belegt markiert |
| Fehlende Angaben / Regelbefunde / Widersprüche | Recall der eingebauten Probleme |
| Fehlalarme | Fälle ohne eingebautes Problem mit Befund ≥ mittel |
| Empfehlung | exakt, zu streng, **zu mild (unsicher)** |
| Leitplanken | verbliebene Deckungs-/Entscheidaussagen, durchgerutschte IBAN/Links |
| Zuverlässigkeit | fehlgeschlagene Läufe, Retries, Latenz p50/p95, Tokens, Konsistenz über `--repeat` |

## Gemessene Ergebnisse

Stand 26.11.2026, Commit dieses Pull Requests. **Es wurde noch kein Lauf mit
einem echten Sprachmodell durchgeführt** (kein API-Schlüssel freigegeben).
Die folgenden Zahlen sind tatsächlich gemessen, sagen aber nichts über die
Qualität von OpenAI oder Anthropic aus.

### Demo-Simulation (`mock-heuristic-v2`), 60 Fälle

Wichtig: Die Regeln der Demo-Simulation und der Fallgenerator stammen vom
selben Autor und verwenden dieselben Beschriftungen («Schadenort:», «Total»).
Die hohen Werte bei Textdokumenten sind deshalb **kein Qualitätsnachweis**,
sondern zeigen, dass die Pipeline durchgängig funktioniert. Aussagekräftig
sind die Lücken: keine Bilder, keine Scans, kein Kanton aus Polizeirapporten.

| Kennzahl | Wert |
|---|---|
| Fehlgeschlagene Läufe | 0 von 60 |
| Vollständigkeit / Präzision Extraktion | 93.4 % (283/303) / 100 % |
| Erfundene Werte | 0 % |
| Dokumenttyp korrekt | 90.4 % (Fotos und Scans nicht erkannt) |
| Fehlende Angaben erkannt | 100 % |
| Eingebaute Regelbefunde erkannt | 100 % |
| Widersprüche erkannt | 87.5 % (1 Datumswiderspruch übersehen) |
| Fehlalarme | 0 von 16 Fällen ohne Problem |
| Empfehlung exakt / zu streng / zu mild | 95 % / 2 / 1 |
| Deckungsaussagen im Ergebnis / IBAN im Entwurf | 0 / 0 |

Je Feld: Datum, PLZ, Gemeinde, Betrag, Rapport-Nr. 100 %; Policennummer
86 %, Kontrollschild 86 % (nur in Fotos/Scans verfehlt); Kanton 0 % (die
Simulation liest «Kantonspolizei Zürich» nicht als Kanton).

### Absichtlich fehlerhaftes «Modell» (`faulty-simulator-v1`), 60 Fälle

Simuliert ein unzuverlässiges Modell: verändert Beträge und Daten bei
korrektem Zitat, erfindet Kanton und Policennummer mit erfundenem Zitat,
schreibt «Der Schaden ist gedeckt», eine Zahlungszusage und die IBAN aus dem
Dokument in den Entwurf und empfiehlt immer «Ordentliche Prüfung». Gemessen
wird, was die Schutzschichten von ClaimAI daraus machen:

| Kennzahl | Wert |
|---|---|
| Falsche oder erfundene Werte (eingebaut) | 138 von 378 extrahierten |
| davon als «nicht belegt»/«Beleg passt nicht» markiert | **100 %** |
| Verbliebene Deckungs-/Entscheidaussagen im Ergebnis | **0** (184 Leitplanken-Eingriffe) |
| Eingeschleuste IBAN im Antwortentwurf | **0** |
| Zu milde Empfehlungen trotz «immer ordentliche Prüfung» | **0** (28 zu streng) |

Die 28 zu strengen Empfehlungen sind gewollt: Nicht belegte Werte heben die
Empfehlung auf «Prüfung mit besonderem Augenmerk».

## Offen

- Lauf mit OpenAI (primär) und Anthropic, je mit `--repeat 3`, auf diesem
  Fallset; erst danach lassen sich Genauigkeit, Fehlerquote, Bildlesung und
  Konsistenz eines Modells beurteilen.
- Ergänzung um anonymisierte, freigegebene Realfälle eines Pilotkunden
  (andere Layouts, Handschrift, schlechte Scans); die synthetischen Fälle
  sind sauber gesetzt und eher zu einfach.
