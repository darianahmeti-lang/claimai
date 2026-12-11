# Rechnungsprüfung – deterministische Prüf-Engine

Stand 9.12.2026. Modul `src/domain/invoice/`. Reine Fachlogik ohne Datenbank,
Netzwerk und KI. In die KI-Analyse eingebunden über
`src/ai/analysis/invoice-audit.ts` (siehe «Einbindung»).

## Warum

Versicherer bezahlen nicht für eine KI-Meinung, sondern für weniger
Prüfaufwand bei nachvollziehbarem Ergebnis. Was sich rechnen oder per
Prüfziffer prüfen lässt, prüft ClaimAI deshalb **ohne KI**: exakt, ohne
Kosten pro Aufruf, ohne erfundene Werte und mit einer Begründung, die eine
Sachbearbeiterin nachrechnen kann. Die KI liefert nur noch die Daten aus
dem Dokument; ob sie aufgehen, entscheidet diese Engine.

Jeder Befund nennt Regel, Schweregrad, Position, erwarteten und
ausgewiesenen Betrag, Differenz, Begründung und den nächsten Prüfschritt.
Kein Befund sagt, dass eine Rechnung falsch ist oder nicht bezahlt werden
soll.

## Bausteine

| Datei | Inhalt |
|---|---|
| `money.ts` | Beträge in Rappen, Parsen von «1'234.50», «Fr. 12.–», «1 234,5» ohne Fliesskommazahlen; Rundung kaufmännisch und auf 5 Rappen |
| `vat.ts` | Schweizer MWST-Sätze, versioniert nach Gültigkeit (2011, 2018, 2024; Quelle ESTV). Neue Sätze werden ergänzt, nie überschrieben |
| `identifiers.ts` | UID (Modulo 11), IBAN (Modulo 97), QR-IBAN (IID 30000–31999), QR-Referenz (rekursiv Modulo 10), Creditor Reference ISO 11649 |
| `qr-bill.ts` | Inhalt des Swiss QR Code (SPC, 31 Pflichtzeilen nach SIX Implementation Guidelines 2.x) und Swico-S1-Rechnungsinformationen (Rechnungsnummer, Datum, UID, MWST) |
| `validate.ts` | Menge × Einzelpreis, Summe der Positionen, MWST-Satz am Rechnungsdatum, MWST-Betrag, Zwischensumme + MWST = Total, 5-Rappen-Rundung, identische Positionen |
| `duplicates.ts` | Fingerabdrücke für doppelt eingereichte Rechnungen: Zahlungsreferenz; Rechnungssteller (UID/IBAN) + Rechnungsnummer (stark); Konto + Betrag + Datum (möglich) |
| `consistency.ts` | Gedruckte Rechnung gegen ihren QR-Code (Betrag, Währung, Konto, Rechnungsnummer, UID, Datum, MWST) und Prüfziffern von UID/IBAN |
| `compare.ts` | Offerte ↔ Rechnung: Zuordnung über Wort- und Zeichenähnlichkeit (DE/FR/IT), Einheiten normalisiert; Ergebnis je Position: unverändert, Preis-, Mengen-, Betragsänderung, neu, nicht verrechnet, unklar |

## Regeln

| Regel | Schweregrad | Toleranz |
|---|---|---|
| `LINE_TOTAL_MISMATCH` | mittel | 1 Rappen je Position |
| `NET_SUM_MISMATCH` / `GROSS_SUM_MISMATCH` | mittel | 1 Rappen |
| `VAT_RATE_UNKNOWN` | mittel | – |
| `VAT_RATE_PREVIOUS_PERIOD` | niedrig | Satz der Vorperiode: Leistungsdatum prüfen |
| `VAT_AMOUNT_MISMATCH` | mittel | max(1, ⌈Positionen/2⌉) Rappen (MWST je Position gerundet) |
| `ROUNDING_5_RAPPEN` | Info | Total auf 5 Rappen gerundet, Abweichung ≤ 2 Rappen |
| `GROSS_TOTAL_MISMATCH` | mittel | – |
| `DUPLICATE_LINE` | niedrig | identische Bezeichnung, Menge, Preis; kann legitim sein |
| `UID_INVALID` | niedrig | Prüfziffer der UID falsch |
| `IBAN_INVALID` | mittel | Prüfziffer der IBAN falsch |
| `QR_AMOUNT_MISMATCH` | mittel | Betrag im QR-Code ≠ gedrucktes Total |
| `QR_IBAN_MISMATCH` | hoch | Konto im QR-Code ≠ gedrucktes Konto (Hinweis auf manipulierte Zahlungsangaben) |
| `QR_UID_MISMATCH` | mittel | UID im QR-Code (Swico S1) ≠ gedruckte UID |
| `QR_INVOICE_NUMBER_MISMATCH` / `QR_DATE_MISMATCH` / `QR_VAT_MISMATCH` | niedrig | QR-Daten passen nicht zur gedruckten Rechnung |
| `QR_CURRENCY_MISMATCH` | mittel | Währung im QR-Code ≠ Rechnungswährung |

Beim Vergleich Offerte ↔ Rechnung löst Ähnlichkeit allein nie einen Befund
aus. Liegt eine zweite Zuordnung fast gleichauf (Abstand < 0.08) oder ist
die Ähnlichkeit schwach (< 0.6), lautet das Ergebnis «unklar – bitte
manuell zuordnen». Unter 0.45 wird nicht zugeordnet.

## Einbindung in die KI-Analyse

Prompt `claim-analysis-v2.2`: Das Modell liest je Position zusätzlich
Menge und Einzelpreis und je Rechnung/Offerte Rechnungsnummer,
Zwischensumme, MWST-Satz, MWST-Betrag und Total – wörtlich wie gedruckt,
ohne zu rechnen oder zu korrigieren. Einheit (aus dem bestätigten Zitat),
UID und IBAN (per Muster aus dem Text) liest ClaimAI selbst. Fehlende
Angaben sind leer (keine `null`, damit das Schema unter Anthropics Grenze
von 16 Union-Feldern bleibt).

`auditInvoices` rechnet **nur mit Zahlen, die wörtlich im Dokument
stehen**: eine Positionssumme, deren Zitat gefunden wurde und den Betrag
enthält; Menge und Einzelpreis innerhalb dieses Zitats; Totale und
MWST, die im Text vorkommen. Was das Modell falsch gelesen oder erfunden
hat, wird weggelassen und die betroffene Prüfung übersprungen. Wurden
nicht alle Positionen bestätigt, werden sie nicht gegen die Zwischensumme
summiert; eine nicht gelesene MWST gilt als unbekannt, nicht als null.

Steht **keine Zwischensumme** auf der Rechnung, zeigen die bestätigten
Positionen, wie sie gerechnet ist – ebenfalls nur aus gedruckten Zahlen:
Ergeben sie genau «Total minus MWST», sind es Nettopreise, und die MWST
wird auf ihrer Summe nachgerechnet. Ergeben sie genau das Total, ist die
MWST darin enthalten (Prüfung als «inkl. MWST»). Passt keines von beiden,
fehlt eine Position oder ist eine nicht bestätigt, wird nichts hergeleitet
und keine MWST geprüft.

**Rabatte, Gutschriften, mehrere MWST-Sätze** (11.12.2026):
- Ein negativer Betrag gilt nur als belegt, wenn er im Dokument mit
  Minuszeichen steht («CHF -120.00», «– CHF 120.00», «120.00-»; «Fr. 120.–»
  ist positiv). Damit werden Rabattzeilen und Gutschriften nachgerechnet.
- Liest das Modell eine Rabattzeile ohne Minus, gilt das gedruckte
  Vorzeichen (nur wenn der Betrag im Zitat ausschliesslich negativ steht).
- Stehen **zwei oder mehr MWST-Sätze** auf der Rechnung, liest ClaimAI die
  MWST-Zeilen selbst aus dem Text (Satz, Bemessungsgrundlage, Betrag) und
  prüft jede einzeln sowie Zwischensumme + alle MWST = Total. Mehrdeutige
  Zeilen (derselbe Satz zweimal, Grundlage nicht grösser als der Betrag)
  liefern keinen Betrag; die betroffene Prüfung entfällt. 0 % und
  Totalzeilen («Total inkl. 8.1 % MWST») zählen nicht als MWST-Zeile.
  Vorher meldete eine korrekte Rechnung mit zwei Sätzen zwei Fehlalarme.

Befunde erscheinen als Regelbefunde in der Analyse und können die
Empfehlung nur verschärfen. Liegen Offerte und Rechnung vor, werden sie
verglichen: geänderte und neue Positionen als Hinweis (tief), Mehrkosten
über 10 % gegenüber der Offerte als Widerspruch (mittel,
`ESTIMATE_EXCEEDED`). Die Prüfansicht zeigt einen Abschnitt
«Rechnungsprüfung» (nachgerechnete Positionen, Gegenüberstellung).
Der **Prüfbericht** (`/app/claims/[id]/bericht`, nur Mitarbeitende) fasst
Ergebnis, Rechnungsprüfung, Befunde mit Fundstellen, offene Fragen und
Grenzen auf einer druckbaren Seite zusammen («Drucken / als PDF
speichern» im Browser, ohne zusätzliche Bibliothek); jedes Öffnen wird
im Audit-Log als `DATA_EXPORTED` (`kind: CLAIM_REPORT`) erfasst.
Jeder Befund lässt sich einzeln **bestätigen oder (mit Begründung)
verwerfen** (`FindingReview`, Audit `AI_FINDING_REVIEWED`); Analyse,
Empfehlung und Fall bleiben unverändert. Der Regelcode wird mitgespeichert,
damit häufig verworfene Regeln sichtbar werden: Die Seite **Prüfqualität**
(`/app/pruefqualitaet`, Admin, Manager, Auditor) zeigt je Regel bestätigt,
verworfen, Anteil und die letzten Begründungen der letzten 90 Tage und
markiert Regeln ab 3 Bewertungen mit mindestens 50 % verworfen.
Gescannte Rechnungen ohne Textebene werden noch nicht nachgerechnet.

## QR-Rechnung: Code lesen und mit dem Druck abgleichen

Beim Upload liest der Extraktions-Job den Swiss QR Code direkt aus der Datei,
ohne KI (`src/ai/analysis/qr-reader.ts`, Bibliothek `jsqr`, Apache-2.0):
PDF-Seiten werden lokal gerendert (2-fach, zweiter Versuch 3-fach), Fotos in
Originalauflösung gelesen (die für die KI verkleinerte Kopie verliert kleine
Codes). Nur Inhalte mit Kennung `SPC` werden übernommen und am Dokument
gespeichert (`Document.qrBillPayload`, in Logs geschwärzt).

Die Rechnungsprüfung vergleicht den QR-Inhalt mit der gedruckten Rechnung –
Betrag, Konto, Währung und die Swico-Daten (Rechnungsnummer, UID, Datum,
MWST) – und zwar nur mit gedruckten Werten, die im Text bestätigt sind; der
Befund zitiert die gedruckte Zeile. Ein anderes Konto im QR-Code
(`QR_IBAN_MISMATCH`, hoch) führt zur Empfehlung «An Fachstelle übergeben»:
das ist das Muster einer umgeleiteten Zahlung. Ein Code, der kein gültiger
Swiss-QR-Code ist, wird gemeldet (`QR_BILL_INVALID`). Prüfansicht und
Prüfbericht zeigen, was der QR-Code enthält und womit er abgeglichen wurde.

Zahlungsreferenz, Konto und Swico-Daten des QR-Codes dienen auch als
Fingerabdruck für doppelte Rechnungen – damit wird eine fotografierte oder
gescannte Rechnung ohne Textebene in einem anderen Fall wiedererkannt.

## Doppelte Rechnungen über Fälle hinweg

Beim Analysieren eines Falls liest ClaimAI aus dem Text jeder Rechnung –
ohne KI – Rechnungsnummer, UID und IBAN (`text-identity.ts`) und bildet
daraus Fingerabdrücke (UID + Nummer, IBAN + Nummer). Diese werden im
eigenen Mandanten mit den Rechnungen anderer, nicht gelöschter Fälle
verglichen. Trifft einer zu, meldet die Analyse
`DUPLICATE_INVOICE_OTHER_CLAIM` (hoch, Vorschlag «an Spezialisten
weitergeben») mit der Nummer des anderen Falls – auch wenn die Datei
selbst eine andere ist (neu gescannt, umbenannt). Byte-identische Dateien
meldet weiterhin `DUPLICATE_DOCUMENT_OTHER_CLAIM`. Gespeichert werden nur
die normalisierten Kennungen (Tabelle `InvoiceFingerprint`, additive
Migration `20261209200000_invoice_fingerprints`), gelöscht mit Dokument
oder Fall. Offerten haben keinen Fingerabdruck.

## Benchmark

`npm run invoice:benchmark` – 36 synthetische Rechnungen und Offerten
(`src/ai/benchmark/invoice-cases.ts`): 4 Gewerke, Deutsch/Französisch/
Italienisch, 18 Varianten (sauber, 5-Rappen-Rundung, Positions-, Summen-,
MWST-Betrags-, MWST-Satz-, Total-Fehler, doppelte Position, ungültige UID,
QR-Betrag, QR-Konto, sechs Offertenvarianten, doppelt eingereichte
Rechnung). Firmen sind «Beispiel/Muster»-Firmen, UID, QR-IBAN und
QR-Referenz synthetisch mit gültigen Prüfziffern. Jeder eingebaute Fehler
hat eine ausdrückliche Erwartung, saubere Fälle haben keine.

Regel-Benchmark (Engine auf den Sollwerten der Fälle, ohne KI), 9.12.2026:

| Kennzahl | Wert |
|---|---|
| Precision / Recall der Befunde | 100 % / 100 % (10 Regeln) |
| Fehlalarme in Fällen ohne eingebauten Fehler | 0 |
| Offertenvergleich exakt | 12 / 12 |
| Doppelte Rechnungen | 2 / 2, 0 Fehlalarme |
| Laufzeit für 36 Fälle | ca. 20 ms |

Das misst nur die Regeln. Mit `-- --provider mock|anthropic|openai` läuft
die ganze Kette: Das Modell liest den gedruckten Text, die Analyse prüft,
der QR-Inhalt kommt aus den Falldaten (der echte Leser ist separat auf
gerenderten PDFs, Scans und Fotos getestet, `qr-reader.test.ts`) und läuft
durch denselben Abgleich wie im Produkt. Mit der Demo-Simulation
(feste Muster, kein Modell) ergibt die Kette 100 % Precision/Recall, 0
Fehlalarme, 12/12 Vergleiche und 630/630 korrekt gelesene Zahlen – das
prüft die Kette, nicht ein Modell. Beide Werte sind als Unit-Tests
festgehalten.

**Live-Probeläufe mit Claude Sonnet 5.5** (9.12.2026, synthetische Fälle,
je 5 Fälle – Proben, keine Aussage über das ganze Fallset):

| Lauf | Fälle | Ergebnis | Zahlen korrekt gelesen | Tokens Ein/Aus | Kosten ca. |
|---|---|---|---|---|---|
| Rechnungen | INV-001–005 (sauber, Rundung, Positions-, Summen-, MWST-Fehler) | 4/4 Fehler gefunden, 0 Fehlalarme | 65/65 | 26'174 / 20'114 | USD 0.25 |
| Offerte ↔ Rechnung | INV-012–016 (unverändert, umformuliert, Menge, Preis, neue Position) | 5/5 Vergleiche exakt, 0 Fehlalarme | 133/133 | 27'740 / 25'061 | USD 0.31 |

Latenz je Fall 20–40 s, weil die ganze Schadenanalyse (Zusammenfassung,
Antwortentwurf usw.) mitläuft; davon entfallen rund 4'000 Ausgabe-Tokens
auf Text, den eine reine Rechnungsprüfung nicht braucht.

Ein erster Live-Lauf scheiterte (HTTP 400, «compiled grammar is too
large»): Das Antwortschema mit Einheit, MWST je Position, UID und IBAN als
Modellfeldern war für Anthropics Structured Outputs zu gross. UID und IBAN
werden seither per festem Muster aus dem Text gelesen (zuverlässiger als
ein Modell), die Einheit aus dem bestätigten Zitat. Ein Test hält die live
geprüfte Schemaform fest.

## Grenzen (bekannt)

- Synonyme ohne gemeinsame Wörter («Trocknungsgerät» ↔ «Bautrockner»)
  werden nicht zugeordnet, sondern als neu/nicht verrechnet ausgewiesen.
  Vorgesehen: Zuordnungsvorschlag der KI mit Konfidenz, Bestätigung durch
  die Sachbearbeitung.
- Der QR-Leser liest einen Swiss-QR-Code pro Dokument (der erste gefundene)
  aus den ersten drei PDF-Seiten oder aus dem Foto. Sehr kleine, stark
  verzerrte oder unscharfe Codes können unerkannt bleiben; dann fehlt der
  Abgleich, es entsteht kein Befund.
- QR-Rechnung und Swico S1 sind nach den veröffentlichten Regeln umgesetzt
  und mit eigenen Beispielen getestet; vor produktivem Einsatz gegen die
  offiziellen Testfälle von SIX und Swico prüfen.
- Mehrere MWST-Sätze werden aus dem Text gelesen; das Extraktionsschema
  hält weiterhin nur einen Satz. Bei Scans (ohne Textebene) gibt es daher
  keine Prüfung mehrerer Sätze. Teil- und Schlussrechnungen mit Abzug
  früherer Akontozahlungen sind nicht eigens behandelt.
- Kein Abgleich mit dem UID-Register und keine Referenzpreise: die Engine
  prüft Rechnungen in sich und gegeneinander, nicht gegen Marktpreise.

## Nächste Schritte

1. KI-Extraktion um Rechnungsfelder erweitern (Menge, Einheit, Einzelpreis,
   MWST, Zwischensumme, Total, Rechnungsnummer, UID, IBAN), Ergebnis an
   diese Engine geben.
2. Befunde als eigene Datensätze speichern (bestätigen / als irrelevant
   markieren, mit Audit-Log) und Duplikate mandantenweit suchen.
3. Prüfansicht und PDF-Prüfbericht.
