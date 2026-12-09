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

Beim Vergleich Offerte ↔ Rechnung löst Ähnlichkeit allein nie einen Befund
aus. Liegt eine zweite Zuordnung fast gleichauf (Abstand < 0.08) oder ist
die Ähnlichkeit schwach (< 0.6), lautet das Ergebnis «unklar – bitte
manuell zuordnen». Unter 0.45 wird nicht zugeordnet.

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
