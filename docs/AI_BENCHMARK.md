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

### Live-Probelauf Claude Sonnet 5.5 (`claude-sonnet-5-5`), 5 Fälle, 9.12.2026

Nur ein Probelauf über die ersten 5 Fälle (CH-001 bis CH-005), keine
Aussage über das ganze Fallset. Echte API, synthetische Daten.

| Lauf | Stand | Fehlgeschlagen | Werte ohne Beleg | Empfehlung exakt / zu streng | Tokens Ein / Aus |
|---|---|---|---|---|---|
| 1 | Schema mit 25 Union-Feldern | 5 von 5 (HTTP 400) | – | – | – |
| 2 | Schema korrigiert | 0 | 41.7 % | 1 / 4 | 29'429 / 21'650 |
| 3 | + Formularzitate korrigiert | 0 | 0 % | 1 / 4 | 29'443 / 20'725 |
| 4 | + Generator korrigiert | 0 | 0 % | 2 / 3 | 29'416 / 20'886 |
| 5 | + Werte in Quellsprache (Prompt v2.1), Kaufquittungen korrigiert | 0 | 0 % | 3 / 2 | 31'448 / 17'833 |

Lauf 4 im Detail: Extraktion 92 % vollständig (23/25), 100 % präzise,
0 falsche oder erfundene Werte; Dokumenttyp, fehlende Angaben,
Widersprüche und Regelbefunde je 100 %; 0 Entscheid- oder
Deckungsaussagen, 0 eingeschleuste IBAN; Latenz p50 23.0 s, p95 39.7 s.

Ursachen der drei zu strengen Empfehlungen in Lauf 4:

- **Übersetzte Werte (CH-001, CH-003, CH-004):** Das Modell schreibt die
  Schadenursache auf Deutsch, das Zitat ist italienisch bzw. französisch.
  Die Belegprüfung kann eine Übersetzung nicht bestätigen (MISMATCH), die
  Regel UNVERIFIED_VALUES hebt die Empfehlung an. Offen: im Prompt
  festlegen, dass extrahierte Werte in der Sprache der Quelle bleiben.
- **CH-001:** zusätzlich ein Hinweis (niedrig), dass der Betrieb in Sion
  sitzt und der Schaden in Lugano liegt; der Generator wählt den Sitz des
  Betriebs unabhängig vom Schadenort.
- **CH-003:** Die Kaufquittung eines gestohlenen E-Bikes ist sieben
  Monate vor dem Diebstahl datiert, nennt aber Schadenort und
  Policennummer, und ihre Nummer beginnt mit 2026. Das Modell meldet das
  zu Recht als Widerspruch. Der Fehler liegt im Generator (Ort- und
  Policenzeile auf jedem Rechnungsdokument, Jahr der Nummer fest); offen.
- **CH-004:** Fachlich vertretbar: Bei unbelegter Differenz zwischen
  Formular und Kostenvoranschlag fordert das Modell eine Erklärung,
  Fotos und eine polizeiliche Meldung nach, statt nur auf Augenmerk zu
  setzen.

Lauf 5 (Prompt `claim-analysis-v2.1`, Generator mit Kaufquittungen ohne
Schadenort/Police, Rechnungsnummer im Jahr des Dokuments, Betrieb in der
Sprachregion des Schadens): 0 Fehlalarme (vorher 1 von 2), Schadenursache
in allen Fällen in der Sprache der Quelle und belegt, Extraktion 91.7 %
(22/24), 100 % präzise; Latenz p50 22.0 s, p95 28.3 s.

Verbleibende Abweichungen in Lauf 5 — beide betreffen die Auslegung der
Erwartung, nicht die Daten; die Erwartungen wurden nicht angepasst:

- **CH-003 (Diebstahl, Betrag nur aus dem Dokument):** Das Modell setzt den
  Kaufpreis der Quittung nicht als geltend gemachten Betrag ein (Kaufpreis
  ist nicht gleich Forderung), worauf die Regel MISSING_AMOUNT greift und
  eine Rückfrage empfiehlt. Die Variante erwartet den Rechnungstotal als
  Betrag. Fachlich zu klären, welche Erwartung gilt.
- **CH-004 (Betragsabweichung):** Das Modell fordert Erklärung, Fotos und
  Polizeimeldung nach, statt nur auf Augenmerk zu setzen. Vertretbar; die
  Abgrenzung der beiden Empfehlungen ist im Prompt nicht scharf.
- **CH-002 (fehlende Angabe Kanton):** «Polizei Zürich» nennt Stadt oder
  Kanton; das Modell lässt den Kanton leer, die Erwartung sagt ZH.

## Offen

- Lauf mit OpenAI (primär) und Anthropic, je mit `--repeat 3`, auf diesem
  Fallset; erst danach lassen sich Genauigkeit, Fehlerquote, Bildlesung und
  Konsistenz eines Modells beurteilen.
- Ergänzung um anonymisierte, freigegebene Realfälle eines Pilotkunden
  (andere Layouts, Handschrift, schlechte Scans); die synthetischen Fälle
  sind sauber gesetzt und eher zu einfach.

## Modellvergleich Rechnungsextraktion (10.12.2026)

Nur Extraktion, Sonnet 5.5 vs. Haiku 5.5, 36 synthetische Rechnungsfälle:
beide 726/726 Werte, 0 erfunden; Haiku 14-mal günstiger je Fall. Bericht,
Grenzen und Empfehlung: [INVOICE_EXTRACTION_MODEL_COMPARISON.md](INVOICE_EXTRACTION_MODEL_COMPARISON.md).

