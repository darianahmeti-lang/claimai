# KI-Schadenanalyse (v2)

Die KI bereitet einen Schadenfall für die Sachbearbeitung vor. Sie **entscheidet
nie**: Es gibt keine Empfehlung «genehmigen» oder «ablehnen», und jede Analyse
bleibt ein Vorschlag, bis eine berechtigte Person ihn übernimmt oder mit
Begründung davon abweicht (beides im Audit-Log).

## Ablauf

```
Upload ─► Malware-Scan ─► Textextraktion (pdf-parse) ─┐
                                                       ▼
claim.analyze (Worker) ─► Dokumentaufbereitung ─► Provider ─► Belegprüfung ─► Regelprüfungen ─► Leitplanken ─► AIRun + Audit + Webhook
                          inputs.ts                 provider.ts  verify.ts       checks.ts         guardrails.ts
```

| Datei | Aufgabe |
|---|---|
| `src/ai/analysis/schema.ts` | Antwortvertrag des Modells (zod + strikte JSON-Schema-Fassung) und das gespeicherte Ergebnis |
| `src/ai/analysis/prompts.ts` | Systemprompt und Datenblöcke mit zufälliger Grenzmarke pro Lauf |
| `src/ai/analysis/inputs.ts` | Text- und Bildbudget, Scans rendern, Fotos verkleinern, HEIC aussortieren |
| `src/ai/openai-provider.ts` | OpenAI Chat Completions, Structured Outputs (`strict: true`), Bilder, `store: false` |
| `src/ai/anthropic-provider.ts` | Anthropic Messages API, Structured Outputs (`output_config.format`) mit demselben Schema, Bilder; ohne erzwungenen Tool-Aufruf, den Claude Sonnet 5.5 und Opus 5.5 ablehnen |
| `src/ai/mock-provider.ts` | Regelbasierte Demo-Simulation ohne Modell (Tests, Demos, Benchmark-Basislinie) |
| `src/ai/provider.ts` | Wiederholungen, Timeouts, Fehlerklassen, sichere Protokollierung |
| `src/ai/analysis/verify.ts` | Prüft jedes Zitat gegen seine Quelle und ob es den Wert enthält |
| `src/ai/analysis/checks.ts` | Deterministische Regeln (siehe unten) |
| `src/ai/analysis/guardrails.ts` | Entfernt Deckungs-/Entscheidaussagen und fremde Kontakt-/Zahlungsdaten |
| `src/ai/analysis/invoice-audit.ts` | Rechnungsprüfung in der Analyse: Rechnungsangaben des Modells, nur wörtlich belegte Zahlen, nachgerechnet von der Prüf-Engine `src/domain/invoice` (siehe `docs/INVOICE_AUDIT.md`) |
| `src/ai/analysis/pipeline.ts` | Setzt alles zusammen; Regeln können die Empfehlung nur verschärfen |
| `src/jobs/handlers/claim-analyze.ts` | Hintergrundjob: lädt Fall (mandantengebunden), speichert Ergebnis, Audit, Webhook |
| `src/components/claims/ai-analysis-panel.tsx` | Prüfansicht für Sachbearbeiter |

## Konfiguration

| Variable | Standard | Bedeutung |
|---|---|---|
| `AI_PROVIDER` | `mock` | `openai` (primär), `anthropic` oder `mock` |
| `AI_MODEL` | je Anbieter | ohne Angabe `gpt-4o-mini` bzw. `claude-sonnet-5-5`; das Modell sollte im Pilot anhand des Benchmarks gewählt werden |
| `AI_API_KEY` | – | nur über Secret-Store/Umgebung, nie im Repository |
| `AI_MAX_INPUT_CHARS` | 20000 | Text je Dokument |
| `AI_MAX_TOTAL_INPUT_CHARS` | 60000 | Text aller Dokumente eines Falls |
| `AI_MAX_DOCUMENTS_PER_CLAIM` | 10 | Dokumente je Analyse |
| `AI_MAX_IMAGES` | 8 | Fotos und gerenderte Scan-Seiten je Analyse |
| `AI_PDF_RENDER_PAGES` | 3 | Seiten, die aus einem PDF ohne Textebene gerendert werden |
| `AI_MAX_OUTPUT_TOKENS` | 16000 | Ausgabelimit inkl. Denk-Tokens der aktuellen Claude-Modelle; wird es erreicht, schlägt der Lauf klar fehl statt halbe Daten zu speichern |
| `AI_EFFORT` | – | nur Anthropic: `low`, `medium`, `high`, `xhigh` oder `max`; leer = Standard des Modells (Opus 5.5: `medium`, Sonnet 5.5: `high`) |
| `AI_TIMEOUT_MS` | 180000 | je Versuch; das Modell denkt vor der Antwort |
| `AI_MAX_RETRIES` | 2 | nur bei 408/409/425/429/5xx/529, Timeouts, Netzfehlern und einmal bei Schemaverletzung; mit Backoff, Jitter und `Retry-After` |

Ist `AI_PROVIDER` gesetzt, aber kein Schlüssel vorhanden, läuft die
Demo-Simulation — mit Warnung im Log, Kennzeichnung im Ergebnis und
`provider = mock` im `AIRun`.

## Antwortvertrag und Belege

Jeder extrahierte Wert (Schadendatum, Ort, PLZ, Gemeinde, Kanton, Ursache,
Policennummer, Kontrollschild, Polizeirapport-Nr., geltend gemachter Betrag,
Rechnungspositionen) kommt mit mindestens einem Beleg: Quelle (Formular oder
Dokument-ID) und wörtliches Zitat. ClaimAI prüft serverseitig:

| Status | Bedeutung |
|---|---|
| Belegt (`VERIFIED`) | Zitat steht in der Quelle und enthält den Wert (Datum/Betrag werden geparst, Schweizer Schreibweisen wie `1'234.50`, `1’234.50`, `Fr. 980.–`, `12. März 2026`) |
| Beleg passt nicht (`MISMATCH`) | Zitat existiert, enthält den Wert aber nicht |
| Nicht belegt (`UNVERIFIED`) | kein Beleg oder Zitat nirgends zu finden |
| Aus Bild (`IMAGE_SOURCE`) | Zitat stammt aus einem Bild, das dem Modell gezeigt wurde; visuell prüfen |

Nicht belegte oder abweichende Werte erzeugen den Regelbefund
`UNVERIFIED_VALUES` und heben die Empfehlung mindestens auf «Prüfung mit
besonderem Augenmerk». Erfundene Dokumente werden verworfen.

**Police und Deckung:** Policendaten (Nummer, Produkt, Laufzeit, Status,
«Schadendatum in Laufzeit») stammen ausschliesslich aus den Stammdaten. Das
Modell darf keine Deckungs-, Haftungs-, Genehmigungs- oder Zahlungsaussage
machen; solche Sätze werden entfernt und als Leitplanken-Eingriff angezeigt.
Kanton und Policennummer dürfen nur übernommen werden, wenn sie in einer
Quelle stehen — nie aus PLZ oder Ortsname abgeleitet.

## Empfehlungen

| Wert | Bedeutung |
|---|---|
| `REVIEW_STANDARD` | Ordentliche Prüfung |
| `REVIEW_WITH_ATTENTION` | Prüfung mit besonderem Augenmerk |
| `REQUEST_MORE_INFORMATION` | Angaben nachfordern (Fall wechselt auf «Info benötigt») |
| `REFER_TO_SPECIALIST` | An Fachstelle übergeben |

Die gespeicherte Empfehlung ist die strengere aus Modell und Regeln. Weicht
sie ab, sieht die Sachbearbeitung beide samt Gründen.

## Regelprüfungen (`checks.ts`)

| Code | Art | Wirkung |
|---|---|---|
| `MISSING_LOCATION`, `MISSING_AMOUNT`, `MISSING_DOCUMENTS` | fehlend | Angaben nachfordern |
| `UNREADABLE_DOCUMENT` | fehlend | Dokument ohne lesbaren Inhalt, HEIC-Foto |
| `MISSING_POLICE_REPORT` | fehlend | Diebstahl/Einbruch ohne Polizeirapport |
| `MISSING_PLATE` | fehlend | Fahrzeugschaden ohne Kontrollschild |
| `AMOUNT_MISMATCH`, `DATE_MISMATCH` | Widerspruch, mittel | Formular vs. belegte Dokumentangabe |
| `INCIDENT_IN_FUTURE` | Widerspruch, hoch | |
| `DOCUMENT_BEFORE_INCIDENT` | Auffälligkeit, mittel | Rechnung/Rapport vor dem Schadendatum (nicht bei Diebstahl) |
| `LATE_REPORT` | Auffälligkeit, mittel | Meldung > 365 Tage nach Schaden |
| `CURRENCY_MISMATCH` | tief | |
| `HIGH_AMOUNT` | tief | > CHF 10'000, Kompetenzordnung |
| `DUPLICATE_LINE_ITEM` | mittel | gleiche Position mehrfach |
| `POLICY_NOT_ACTIVE`, `OUTSIDE_POLICY_PERIOD` | Widerspruch, hoch | aus Stammdaten |
| `POLICY_NUMBER_MISMATCH` | mittel | Dokument nennt andere Police |
| `DUPLICATE_DOCUMENT_OTHER_CLAIM` | hoch | gleicher Inhalt (SHA-256) in anderem Fall **desselben Mandanten** → Fachstelle |
| `DUPLICATE_DOCUMENT_SAME_CLAIM` | tief | doppelt hochgeladen |
| `UNVERIFIED_VALUES` | mittel | Werte ohne passenden Beleg |
| `PROMPT_INJECTION` | Sicherheit, hoch | Anweisungen an die KI im Text (DE/FR/IT/EN) |

## Sicherheit und Datenschutz

- **Prompt Injection:** Inhalte von Meldenden und Dritten stehen nur in
  Datenblöcken mit zufälliger Grenzmarke; das Modell hat keine Werkzeuge und
  kein Feld für Entscheide; Belegprüfung, Regel `PROMPT_INJECTION`,
  Leitplanken und «Regeln heben nur an» wirken unabhängig vom Modell.
- **Mandantentrennung:** Der Job lädt Fall und Dokumente mit `tenantId`;
  die Duplikatsuche ist auf den Mandanten beschränkt (Integrationstest).
- **Datenminimierung:** An den Anbieter gehen Falldaten, Policen-Stammdaten,
  Dokumenttexte und Bilder — nicht die Personenfelder der meldenden Person
  (Name, E-Mail, Telefon, Adresse). Was in Beschreibung und Dokumenten steht,
  geht mit; das ist für die Analyse nötig und im Auftragsbearbeitungsvertrag
  mit dem Anbieter zu regeln. OpenAI-Anfragen setzen `store: false`;
  ob der Anbieter-Account Zero Data Retention hat, ist vertraglich zu klären.
- **Protokollierung:** Logs enthalten Anbieter, Modell, Versuch, HTTP-Status,
  Latenz und Tokens — keine Inhalte. Fehlermeldungen enthalten keinen
  Antworttext des Anbieters. Das Audit-Log (`AI_ANALYSIS_COMPLETED`) enthält
  nur Zähler, Codes, Empfehlung und Tokens.
- **Antwortentwurf:** wird nie automatisch versendet; IBAN, Links, E-Mail-
  Adressen und Telefonnummern werden entfernt.

## Grenzen

- HEIC/HEIF wird nicht konvertiert (Hinweis an Sachbearbeitung).
- Bilder werden nur von OpenAI/Anthropic gelesen; die Demo-Simulation liest
  keine Bilder und keine Scans.
- Werte aus Bildern lassen sich nicht textuell gegenprüfen (`IMAGE_SOURCE`).
- Freitext (Zusammenfassung, Modellbefunde) kann innerhalb der Leitplanken
  durch ein manipuliertes Dokument beeinflusst werden; die Quellen sind
  deshalb immer sichtbar.
- Die Mustererkennung der Leitplanken ist sprachbasiert (DE/FR/IT/EN) und
  nicht vollständig; ungewöhnliche Formulierungen können durchrutschen.

## Benchmark

Siehe [`AI_BENCHMARK.md`](AI_BENCHMARK.md): `npm run ai:benchmark`.
