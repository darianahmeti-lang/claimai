# Produktstrategie: Rechnungsprüfung für Schweizer Sachversicherer

Stand 10.12.2026. Arbeitsgrundlage für Produktentscheide und erste
Kundengespräche. **Alles Marktbezogene hier ist Hypothese**: Es gibt keine
Kunden, keine Interviews und keine gemessenen Einsparungen. Jede Hypothese
nennt, wie sie geprüft wird.

## 1. Das Problem, das wir lösen

Bei Sachschäden (Hausrat, Gebäude, Haftpflicht) landet am Ende fast immer
eine **Handwerkerrechnung**, oft nach einer **Offerte**. Die Prüfung ist
heute manuelle Routinearbeit der Sachbearbeitung:

| Arbeitsschritt heute | Fehler- oder Kostenrisiko | ClaimAI |
|---|---|---|
| Positionen und Totale nachrechnen | Rechenfehler, falsche MWST, alter MWST-Satz | deterministisch nachgerechnet, mit Fundstelle |
| Rechnung mit Offerte vergleichen | Mehrmengen, neue Positionen, Mehrkosten unbemerkt | Positionsvergleich, Mehrkosten > 10 % als Befund |
| Zahlungsdaten übernehmen | **umgeleitete Zahlung**: QR-Code zahlt auf ein anderes Konto als gedruckt | QR-Code gelesen und mit dem Druck abgeglichen, Abweichung → Fachstelle |
| Doppelte Einreichung erkennen | gleiche Rechnung in zwei Fällen, als neue Datei oder Foto | Fingerabdrücke aus Text und QR-Code, mandantenweit |
| Ergebnis dokumentieren | Prüfung nicht nachvollziehbar, Rückfragen | Prüfbericht mit Fundstellen, Bewertung je Befund |

Hypothese H1: Sachbearbeitende verbringen spürbar Zeit mit dem Nachrechnen
und Vergleichen von Handwerkerrechnungen, und Zahlungs- oder Doppelbetrug
über Rechnungen kommt vor. *Prüfen:* 5–8 Gespräche mit Schadenleitern;
Zeitmessung an 20–50 anonymisierten Rechnungen im Pilot.

## 2. Warum ClaimAI das besser kann als ein generisches Werkzeug

- **Schweiz-spezifisch statt generisch:** versionierte MWST-Sätze (2011,
  2018, 2024), UID-Prüfziffer, QR-Rechnung inklusive Swico S1, 5-Rappen-
  Rundung, Dokumente auf Deutsch, Französisch und Italienisch.
- **Nachvollziehbar statt Black Box:** Die KI liest nur; gerechnet wird
  deterministisch und nur mit Zahlen, die wörtlich im Dokument stehen. Jeder
  Befund hat Fundstelle, erwarteten und ausgewiesenen Wert. Das ist, was eine
  Schadenabteilung intern und gegenüber Kunden vertreten kann.
- **Keine Entscheidung durch die KI:** Befunde und Empfehlungen, keine
  Deckungs- oder Zahlungsentscheide. Senkt das regulatorische und das
  Reputationsrisiko des Kunden.
- **Kosten pro Rechnung nahe null:** gemessen USD 0.0009 (Haiku 5.5) bis
  USD 0.012 (Sonnet 5.5) für das Auslesen einer Rechnung; die Prüfung
  selbst kostet praktisch nichts. Das erlaubt Preise pro Rechnung, die sich
  auch bei kleinen Beträgen lohnen.

Hypothese H2: Bestehende Schadensysteme und generische Dokumentenerfassung
(OCR, Rechnungseingang) liefern Felder, aber keine fachliche Prüfung mit
Schweizer Regeln und Fundstellen. *Prüfen:* in den Gesprächen nach dem
heutigen Werkzeug fragen; eine Vergleichsprüfung auf denselben Rechnungen.

## 3. Wer kauft (Segmente, Reihenfolge)

1. **Private Sachversicherer** (Hausrat, Gebäude, Haftpflicht): viele
   Handwerkerrechnungen, Schadenabteilung mit Sachbearbeitung. Einstieg.
2. **Kantonale Gebäudeversicherungen:** Elementarschäden mit vielen
   Handwerkerrechnungen pro Ereignis; Doppel- und Mehrkosten relevant.
3. **Schadenexperten und Regulierungsbüros** im Auftrag von Versicherern:
   prüfen Rechnungen berufsmässig; Bericht ist ihr Produkt.
4. Später: **Motorfahrzeug** (Garagenrechnungen), **Rechtsschutz**
   (Anwaltsrechnungen) – andere Positionslogik, gleicher Kern.

Hypothese H3: Segment 1 hat das grösste Volumen, Segment 3 den kürzesten
Verkaufszyklus. *Prüfen:* je zwei Gespräche pro Segment.

## 4. Preismodell (Vorschlag, zu validieren)

- **Plattformgebühr pro Monat** (Benutzer, Mandant, Support, Betrieb in der
  Schweiz/EU) – die bestehenden Pläne (`src/lib/plans.ts`) als Ausgangslage.
- **Preis pro geprüfter Rechnung** in Stufen (z. B. inklusive Kontingent,
  danach pro Rechnung). Begründung: der Nutzen skaliert mit dem Volumen,
  unsere Kosten pro Rechnung sind sehr tief → hohe Bruttomarge.
- **Pilot** zu Fixpreis mit messbarem Ziel (Zeit pro Rechnung, gefundene
  Abweichungen), danach Jahresvertrag.

Kein Preis wird ohne Bestätigung durch den Betreiber in ein Angebot
übernommen. *Prüfen:* Zahlungsbereitschaft pro Rechnung vs. pro Benutzer in
den Gesprächen.

## 5. Was als Nächstes gebaut wird (priorisiert)

| Prio | Funktion | Kundennutzen | Wirtschaftlich | Aufwand |
|---|---|---|---|---|
| 1 | Pilotfähigkeit: anonymisierte Rechnungen hochladen, Messung «Zeit pro Rechnung» und «gefundene Abweichungen» | belegt den Nutzen | Voraussetzung für jeden Verkauf | klein |
| 2 | Haiku-Extraktion mit Rückfall auf Sonnet produktiv | gleiche Qualität | Kosten pro Rechnung −90 % | mittel |
| 3 | Rechnungseingang per E-Mail/Postfach und API (Massenprüfung) | weniger Klicks | Volumen → Umsatz pro Rechnung | mittel |
| 4 | Mehrere MWST-Sätze, Rabatte, Teil- und Schlussrechnungen | deckt mehr reale Rechnungen ab | weniger manuelle Restfälle | mittel |
| 5 | Referenzwerte (Stundenansätze nach Gewerk/Region) aus anonymisierten Kundendaten | «ist der Preis üblich?» | starkes Verkaufsargument | gross, Datenbasis nötig |

Nicht gebaut wird, was nur technisch interessant ist (z. B. eigene
OCR-Engine, generische Chat-Funktionen).

## 6. Risiken

- **Datenstandort/Verträge:** KI-Verarbeitung heute über die Anthropic-API
  («global»). Für echte Kundendaten: Betrieb über Bedrock (Zürich) oder
  gleichwertig, Auftragsbearbeitungsvertrag.
- **Abdeckung realer Rechnungen:** Benchmarks sind synthetisch; Scans,
  unübliche Layouts und mehrere MWST-Sätze sind noch nicht gemessen.
- **Kein Penetrationstest durch Dritte** bisher.
