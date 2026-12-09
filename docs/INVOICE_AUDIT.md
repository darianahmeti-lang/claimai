# Rechnungsprüfung – deterministische Prüf-Engine

Stand 9.12.2026. Modul `src/domain/invoice/`. Reine Fachlogik ohne Datenbank,
Netzwerk und KI. Noch nicht an Oberfläche, Datenbank oder KI-Extraktion
angebunden (nächster Schritt, siehe unten).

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

Das misst nur die Regeln. Wie gut ein Modell die Werte aus dem gedruckten
Text liest, misst der KI-Lauf desselben Benchmarks (nächster Schritt); erst
dessen Ergebnis sagt etwas über die Qualität im Einsatz. Ein Unit-Test
hält die 100 % als Regressionsschutz fest.

## Grenzen (bekannt)

- Synonyme ohne gemeinsame Wörter («Trocknungsgerät» ↔ «Bautrockner»)
  werden nicht zugeordnet, sondern als neu/nicht verrechnet ausgewiesen.
  Vorgesehen: Zuordnungsvorschlag der KI mit Konfidenz, Bestätigung durch
  die Sachbearbeitung.
- Das Bild des QR-Codes wird noch nicht gelesen; geprüft wird sein Inhalt.
  Fürs Dekodieren braucht es eine zusätzliche Bibliothek (Entscheid offen).
- QR-Rechnung und Swico S1 sind nach den veröffentlichten Regeln umgesetzt
  und mit eigenen Beispielen getestet; vor produktivem Einsatz gegen die
  offiziellen Testfälle von SIX und Swico prüfen.
- Kein Abgleich mit dem UID-Register und keine Referenzpreise: die Engine
  prüft Rechnungen in sich und gegeneinander, nicht gegen Marktpreise.

## Nächste Schritte

1. KI-Extraktion um Rechnungsfelder erweitern (Menge, Einheit, Einzelpreis,
   MWST, Zwischensumme, Total, Rechnungsnummer, UID, IBAN), Ergebnis an
   diese Engine geben.
2. Befunde als eigene Datensätze speichern (bestätigen / als irrelevant
   markieren, mit Audit-Log) und Duplikate mandantenweit suchen.
3. Prüfansicht und PDF-Prüfbericht.
