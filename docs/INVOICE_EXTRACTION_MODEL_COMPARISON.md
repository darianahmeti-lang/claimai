# Rechnungsextraktion: Claude Sonnet 5.5 vs. Claude Haiku 5.5

Live-Vergleich vom 10.12.2026, freigegeben mit einem Budget von höchstens
USD 1. Nur synthetische Rechnungen und Offerten, keine Kundendaten.

## Ergebnis in Kürze

Auf 36 synthetischen Fällen (726 gedruckte Werte, 146 Positionen) lesen
**beide Modelle jeden Wert richtig**. Kein Wert fehlt, keiner ist erfunden,
jede Position hat einen gefundenen Quellenbeleg, und die Prüf-Engine findet
mit beiden Lesungen genau die eingebauten Fehler, ohne Fehlalarm.
**Haiku kostet je Fall rund 14-mal weniger** (USD 0.0009 statt 0.0118), bei
gleicher Latenz.

**Empfehlung:** Haiku 5.5 kann für die Extraktion von Rechnungen mit
Textebene eingesetzt werden, aber noch nicht als alleiniger Standard ohne
Pilotmessung (Begründung und Bedingungen unten).

## Aufbau

| | |
|---|---|
| Aufgabe | nur Extraktion: Positionen (Betrag, Menge, Einzelpreis, Zitat der Zeile) und Kopf/Totale (Nummer, Datum, Zwischensumme, MWST-Satz, MWST-Betrag, Total). Keine Zusammenfassung, keine Befunde, keine Empfehlung, kein Antwortentwurf. |
| Prompt / Schema | `invoice-extraction-v1` (`src/ai/extraction/invoice-extraction.ts`), structured outputs (`output_config.format`), für beide Modelle identisch |
| Einstellungen | Effort `medium`, `max_tokens` 10'000, Thinking auf Modell-Standard (adaptiv), keine Wiederholung bezahlter Antworten |
| Eingabe | nur die Dokumente (Text-PDFs), kein Meldeformular, keine Policendaten |
| Fälle | Lauf 1: INV-001–018 (vor dem Lauf festgelegt, je Variante ein Fall). Lauf 2: INV-019–036 (dieselben 18 Varianten, andere Sprache und Zahlen), nach Lauf 1 ergänzt, weil beide Modelle bei 100 % lagen. Die Fälle sind unverändert aus `generateInvoiceCases(36)`. |
| Reihenfolge | je Fall erst Sonnet, dann Haiku, damit ein Budget-Stopp beide Modelle bei denselben Fällen anhält |
| Prüfung | dieselbe wie in der Produktion: Zitate gegen den Text (`verify.ts`), Rechnungsprüfung nur mit belegten Zahlen (`invoice-audit.ts`) |
| Sollwerte | die gedruckten Werte der Fälle, nicht verändert. Eine Rechnung mit absichtlich falschem Positionsbetrag hat den falschen Betrag als Sollwert, weil er so gedruckt ist. |
| Budgetsperre | vor jedem Aufruf: bisher ausgegeben + höchstmöglicher Preis dieses Aufrufs (Eingabe-Schätzung + 10'000 Ausgabe-Tokens zum Listenpreis) ≤ Budget, sonst Abbruch des ganzen Laufs |

Messkette vorab ohne API geprüft: Ein «perfekter Leser» aus den Sollwerten
ergibt 363/363 Werte und genau die erwarteten Befunde (`npm run
invoice:extraction-compare -- --dry-run`, Test `extraction-score.test.ts`).

## Kennzahlen (36 Fälle, beide Läufe zusammen)

| Kennzahl | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|
| Precision (Werte) | 100 % | 100 % |
| Recall (Werte) | 100 % | 100 % |
| richtig / Sollwerte | 726 / 726 | 726 / 726 |
| falsch / fehlend / zusätzlich | 0 / 0 / 0 | 0 / 0 / 0 |
| erfunden (Zahl steht nicht im Dokument) | 0 von 726 | 0 von 726 |
| Positionen mit gefundenem Quellenbeleg | 146 / 146 | 146 / 146 |
| Prüf-Engine: Precision / Recall Befunde | 100 % / 100 % | 100 % / 100 % |
| Prüf-Engine: Fehlalarme | 0 | 0 |
| Offertenvergleich exakt | 12 / 12 | 12 / 12 |
| Doppelte Rechnung erkannt | 2 / 2 | 2 / 2 |
| fehlgeschlagene Aufrufe / Wiederholungen | 0 / 0 | 0 / 0 |
| Tokens Eingabe / Ausgabe | 82'756 / 26'058 | 82'599 / 44'812 |
| Kosten gesamt | USD 0.4261 | USD 0.0307 |
| **Kosten je Fall** | **USD 0.0118** | **USD 0.00085** |
| Latenz p50 / p95 / max | 4.0 / 6.7 / 7.1 s | 4.6 / 6.7 / 6.7 s |

Prüf-Engine auf den Sollwerten (Referenz): 100 % / 100 %, 0 Fehlalarme,
12/12 Vergleiche, 2/2 Duplikate. Mit beiden Modellen ist das Ergebnis der
Engine identisch mit der Referenz.

Haiku erzeugt rund 70 % mehr Ausgabe-Tokens (mehr Thinking bei gleichem
Effort), ist pro Token aber 20-mal günstiger.

Je Lauf (Rohdaten in `docs/benchmarks/`):

| Lauf | Fälle | Sonnet richtig / Kosten | Haiku richtig / Kosten |
|---|---|---|---|
| Probelauf | INV-001 | 15/15 · USD 0.0098 | 15/15 · USD 0.0007 |
| Lauf 1 | INV-001–018 | 363/363 · USD 0.2128 | 363/363 · USD 0.0153 |
| Lauf 2 | INV-019–036 | 363/363 · USD 0.2132 | 363/363 · USD 0.0154 |

Je Fall: Rechnung allein ca. USD 0.010 (Sonnet) bzw. 0.0007 (Haiku),
Offerte + Rechnung ca. USD 0.016 bzw. 0.0011. Einzelwerte je Fall stehen in
den JSON-Dateien (Tokens, Kosten, Latenz, Antwort, Bewertung).

## Kosten

| | Betrag |
|---|---|
| Probelauf (1 Fall, beide Modelle) | USD 0.0105 |
| Lauf 1 | USD 0.2282 |
| Lauf 2 | USD 0.2286 |
| **Total** | **USD 0.4673** von USD 1.00 |

Die Kosten sind aus den von der API gemeldeten Tokens zum Listenpreis
berechnet (Sonnet 5.5: USD 2 / 10 je Million Ein-/Ausgabe-Tokens; Haiku
5.5: USD 0.10 / 0.50). Die Abrechnung in der Anthropic-Konsole ist nicht
eingesehen worden; sie sollte damit übereinstimmen.

**Vergleich mit der vollen Analyse** (Sonnet, Prompt v2.2, gleiche 10 Fälle
INV-001–005 und INV-012–016, Lauf vom 9.12.): USD 0.56. Nur Extraktion:
Sonnet USD 0.128 (−77 %), Haiku USD 0.009 (−98 %). Die volle Analyse
liefert mehr (Zusammenfassung, Befunde des Modells, Antwortentwurf); der
Vergleich zeigt, was das Auslesen allein kostet.

Hochgerechnet auf 1'000 Rechnungen (nur Auslesen, Listenpreis): Sonnet ca.
USD 12, Haiku ca. USD 1.

## Grenzen dieser Messung

- **Deckeneffekt:** Beide Modelle liegen bei 100 %. Die Fälle sind
  sauber gesetzte Text-PDFs aus einem Generator: eine Position pro Zeile,
  ein MWST-Satz, keine Rabatte, keine mehrseitigen Tabellen, keine Scans.
  Ein Unterschied zwischen den Modellen auf schwierigeren Dokumenten ist
  damit nicht ausgeschlossen.
- **Statistische Aussage:** 0 Fehler in 726 Werten heisst mit 95 %
  Sicherheit, dass die Fehlerrate je Wert unter etwa 0.4 % liegt
  («Dreierregel»). Für jedes Modell einzeln, auf dieser Art Dokument.
- **Nicht geprüft:** gescannte Rechnungen und Fotos (Bildeingabe),
  handschriftliche Belege, Rechnungen mit mehreren MWST-Sätzen,
  Teilrechnungen, Rabatte, Skonto.
- **Datenstandort:** Die Anfragen liefen über die Anthropic-API
  (Verarbeitung «global»). Für echte Daten gilt weiterhin der offene
  Entscheid (Bedrock Zürich / Vertrag).
- Die Extraktion ist als eigener Aufruf gebaut und gemessen, aber **noch
  nicht in die Fallanalyse eingebaut**.

## Empfehlung

**Ja, Haiku 5.5 kann für die Rechnungsextraktion eingesetzt werden** – für
Rechnungen und Offerten mit Textebene, unter diesen Bedingungen:

1. **Die deterministische Absicherung bleibt Pflicht.** Jede Position braucht
   ein im Text gefundenes Zitat; die Prüf-Engine rechnet nur mit belegten
   Zahlen. Ein falsch gelesener Wert führt so zu einer übersprungenen
   Prüfung, nicht zu einem falschen Befund. Das ist der eigentliche Grund,
   warum ein günstigeres Modell hier vertretbar ist.
2. **Rückfall auf Sonnet**, wenn Haiku keine gültige Antwort liefert, eine
   Position ohne gefundenes Zitat zurückgibt oder ein Total nicht belegt ist.
   Bei der gemessenen Quote würde das selten greifen und kostet dann den
   Sonnet-Preis nur für diese Fälle.
3. **Vor dem Umstellen als Standard:** Pilot mit 20–50 echten,
   anonymisierten Rechnungen, beide Modelle parallel (Schattenbetrieb), mit
   derselben Messung. Erst wenn Haiku dort ebenfalls keine erfundenen Werte
   und eine Recall-Lücke unter 1 % zeigt, wird es Standard.
4. **Scans und Fotos** bleiben bei Sonnet, bis sie gemessen sind.

Wirtschaftlich: Das Auslesen würde von ca. USD 0.05 (volle Analyse mit
Sonnet) auf unter USD 0.001 je Rechnung fallen. Die Rechnungsprüfung wird
damit praktisch kostenneutral und lässt sich auch für Massenprüfungen
(z. B. alle Handwerkerrechnungen eines Bestands) anbieten.

## Reproduzieren

```bash
npm run invoice:extraction-compare -- --dry-run                       # ohne API, prüft die Messkette
AI_API_KEY=… npm run invoice:extraction-compare -- --cases 18 --budget 1 --out docs/benchmarks/run.json
AI_API_KEY=… npm run invoice:extraction-compare -- --offset 18 --cases 18 --budget 1 --out docs/benchmarks/run2.json
```

## Lauf 3: schwierige Layouts und Scans (11.12.2026)

Freigegeben mit höchstens USD 1. 24 Fälle aus `generateHardInvoiceCases`
(gleiche Sollwerte wie die Basisfälle, nur anders gesetzt): je 4–5 Fälle
Spaltentabelle, zweizeilige Positionen, Briefkopf/Zahlteil als Störtext,
«Fr.» mit typografischem Apostroph, dazu 6 Scans ohne Textebene (Foto des
Textes, 1.5° gedreht, JPEG). Gleicher Prompt, gleiches Schema, Effort
`medium`, `max_tokens` 10'000; je Fall erst Sonnet, dann Haiku. Die gestufte
Strategie ist aus den beiden Antworten nachgestellt (keine zusätzlichen
Aufrufe). Rohdaten: `docs/benchmarks/invoice-extraction-hard-2026-12-11.json`.

| | Sonnet 5.5 | Haiku 5.5 | gestuft (Haiku → Sonnet) |
|---|---|---|---|
| Werte richtig, Text-Layouts (18 Fälle) | 363/363 | 363/363 | 363/363 (Haiku in 18/18 Fällen) |
| Werte richtig, Scans (6 Fälle) | 90/90 | 89/90 | 90/90 (alle 6 an Sonnet) |
| falsch / erfunden | 0 / 0 | 0 / 0 | 0 / 0 |
| fehlend | 0 | 1 (Scan INV-003, Betrag Position 3) | 0 |
| Positionen mit gefundenem Beleg (Text) | 73/73 | 73/73 | 73/73 |
| Prüf-Engine (Text-Layouts) | wie Referenz | wie Referenz | wie Referenz |
| Kosten gesamt / je Fall | USD 0.3134 / 0.0131 | USD 0.0227 / 0.0009 | USD 0.1088 / 0.0045 |
| davon Text-Layouts je Fall | USD 0.0123 | USD 0.0009 | USD 0.0009 |
| davon Scans je Fall | USD 0.0154 | USD 0.0010 | USD 0.0154 |
| Latenz p50 / p95 | 4.0 / 6.3 s | 5.1 / 7.0 s | 5.1 / 7.0 s |
| fehlgeschlagene Aufrufe | 0 | 0 | – |

Ausgegeben: **USD 0.3361** von USD 1.00 (Budgetsperre vor jedem Aufruf, kein
Stopp nötig). Bei Scans rechnet die Prüf-Engine nicht nach, weil Werte aus
Bildern nicht gegen eine Textebene bestätigt werden können; ihre Werte sind
gelesen und bewertet, die Befunde fehlen dort erwartungsgemäss (daher die
Engine-Recall von 66.7 % über alle 24 Fälle).

**Beurteilung:** Auf Rechnungen mit Textebene ist Haiku auch bei
schwierigeren Layouts so genau wie Sonnet und belegt jede Position. Der
einzige Fehler betrifft einen Scan – genau der Fall, den die gestufte
Strategie ohnehin an Sonnet gibt. Entscheid: gestufte Extraktion in die
Analyse übernehmen (Haiku für Text, Sonnet für Scans und als Rückfall).
Grenzen unverändert: synthetische Dokumente; reale Rechnungen im Pilot messen.

### Umsetzung in der Analyse (11.12.2026)

In der Schadenanalyse aktiv, sobald `AI_PROVIDER=anthropic` mit Schlüssel
läuft (`AI_INVOICE_EXTRACTION=tiered`, Vorgabe; `off` schaltet ab):

1. Das Analysemodell liest den Fall wie bisher und ordnet die Dokumente ein.
2. Dokumente, die es als Rechnung oder Offerte einordnet, und Dokumente mit
   Swiss QR Code gehen an den Extraktionsschritt. Schadenfotos und Briefe
   nicht (keine Kosten ohne Nutzen).
3. Haiku liest zuerst. Sonnet liest nur, wenn ClaimAIs Prüfungen Haikus
   Antwort nicht bestätigen (Position nicht im Text, Total nicht bestätigt,
   Dokument fehlt, Aufruf fehlgeschlagen) – und direkt bei Scans und Fotos.
4. Die Lesung des Extraktionsschritts ersetzt für diese Dokumente die des
   Analysemodells (Typ, Datum, Summen, Positionen) und durchläuft dieselben
   Prüfungen (Belegzitate, Nachrechnung). Scheitert der Schritt, bleiben die
   Positionen des Analysemodells.
5. Modell, Rückfallgründe, Aufrufe und Kosten stehen in `AIRun.usage.invoiceExtraction`,
   das Modell zusätzlich im Audit-Log und in der Analyseansicht.

Status: entwickelt, lokal und in CI getestet (mit Test-Extraktoren, ohne
API-Aufrufe). Nicht produktiv deployed, nicht mit echten Rechnungen
validiert. Die Analyse fragt weiterhin auch das Hauptmodell nach Positionen;
diese doppelte Arbeit zu streichen (Kosten senken) braucht einen neuen
Live-Test und damit eine neue Budgetfreigabe.
