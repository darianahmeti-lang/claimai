# CTO-Bericht: Rechnungsprüfung als Produktkern

Stand 9.12.2026. Arbeit ohne Rückfragen im Auftrag «technischer Mitgründer».
Alles auf Feature-Branches mit Pull Requests; **nichts gemergt**, kein
Deployment, nur synthetische Daten, KI-Aufrufe nur als kleine Proben
(insgesamt rund USD 1.75 an Anthropic-Kosten, siehe unten).

## 1. Ausgangslage und Entscheid

ClaimAI war eine solide Plattform für Schadenmeldung und KI-Vorprüfung
(Mandanten, Rollen, Upload, Scan, Audit, Tests), aber der Kern, für den
Schweizer Sachversicherer zahlen würden – **Rechnungen und Offerten von
Handwerkern prüfen** –, fehlte fast ganz (Audit Phase A).

Entscheid: Was sich rechnen oder per Prüfziffer prüfen lässt, prüft ClaimAI
**deterministisch und ohne KI**; die KI liest nur die Zahlen aus dem
Dokument, und gerechnet wird nur mit Zahlen, die wörtlich dort stehen.
Begründung:
- **Kundennutzen:** jeder Befund ist nachrechenbar (erwartet, ausgewiesen,
  Differenz, nächster Schritt) – das ist, was eine Schadenabteilung
  akzeptiert und intern vertreten kann.
- **Kosten/Marge:** die Prüfung selbst kostet nichts pro Aufruf (36 Fälle
  in ~20 ms); bezahlt wird nur das Lesen.
- **Risiko:** keine erfundenen Befunde aus Modellfehlern; falsch gelesene
  Zahlen fallen heraus statt Fehlalarme zu erzeugen.
- **Differenzierung:** spezifisch Schweiz (MWST-Sätze versioniert, UID,
  QR-Rechnung inkl. Swico S1, CHF/5-Rappen, DE/FR/IT).

## 2. Was entstanden ist

| PR | Inhalt | Basis | CI |
|---|---|---|---|
| [#29](https://github.com/darianahmeti-lang/claimai/pull/29) | Anthropic-Schema-Grenze, Formularzitate, Generator, npm-Audit | main | grün |
| [#31](https://github.com/darianahmeti-lang/claimai/pull/31) | Werte in Quellsprache (Prompt v2.1), widerspruchsfreie Testdaten | #29 | grün |
| [#32](https://github.com/darianahmeti-lang/claimai/pull/32) | **Prüf-Engine** `src/domain/invoice` | main | grün |
| [#33](https://github.com/darianahmeti-lang/claimai/pull/33) | **Rechnungs-Benchmark** (36 Fälle), QR ↔ gedruckte Rechnung | #32 | grün |
| [#34](https://github.com/darianahmeti-lang/claimai/pull/34) | **Einbindung in die KI-Analyse**, Prüfansicht, Demo-Fall | #31 (+#32/#33) | siehe PR |
| [#35](https://github.com/darianahmeti-lang/claimai/pull/35) | **Doppelte Rechnungen über Fälle hinweg** (Migration, mandantengetrennt) | #34 | siehe PR |
| [#36](https://github.com/darianahmeti-lang/claimai/pull/36) | **Prüfbericht** (druckbar / PDF), MWST-Prüfung ohne gedruckte Zwischensumme | #35 | grün |
| [#37](https://github.com/darianahmeti-lang/claimai/pull/37) | **Befunde einzeln bestätigen / verwerfen** (Migration, auditiert) | #36 | grün |
| #38 | **Prüfqualität:** bestätigte/verworfene Befunde je Regel | #37 | siehe PR |

Merge-Reihenfolge: #29 → #31 → #32 → #33 → #34 → #35 → #36 → #37 → #38 (danach jeweils Basis auf
`main` umstellen).

### Neue Funktionen
- **Rechenprüfung** in Rappen ohne Fliesskommazahlen: Menge × Preis,
  Positionssumme, MWST-Satz am Rechnungsdatum (versioniert 2011/2018/2024,
  ESTV), MWST-Betrag, Total, 5-Rappen-Rundung, identische Positionen.
- **Schweizer Kennungen:** UID (Modulo 11), IBAN, QR-IBAN, QR-Referenz,
  Creditor Reference.
- **QR-Rechnung:** Inhalt des Swiss QR Code samt Swico-S1-Daten
  (Rechnungsnummer, Datum, UID, MWST) und Abgleich mit der gedruckten
  Rechnung – anderes Konto im QR-Code = Befund «hoch».
- **Doppelt eingereichte Rechnungen:** Fingerabdrücke (Referenz,
  Rechnungssteller + Nummer, Konto + Betrag + Datum).
- **Offerte ↔ Rechnung:** Zuordnung auch bei anderer Formulierung (DE/FR/IT),
  unklare Zuordnungen gehen an die Sachbearbeitung, Mehrkosten > 10 % als
  Befund.
- **Doppelt eingereichte Rechnung in einem anderen Fall** (auch als andere
  Datei): Fingerabdruck aus UID/IBAN + Rechnungsnummer, ohne KI gelesen,
  nur im eigenen Mandanten abgeglichen; Befund «hoch», Vorschlag «an
  Spezialisten». Additive Migration `InvoiceFingerprint`.
- **Prüfbericht** je Fall: eine druckbare Seite («als PDF speichern») mit
  Ergebnis, Rechnungsprüfung, Befunden samt Fundstellen, offenen Fragen,
  Grenzen und dem Hinweis «keine Entscheidung»; nur für Mitarbeitende,
  jedes Öffnen im Audit-Log.
- **Befunde bestätigen/verwerfen:** je Befund, Verwerfen nur mit
  Begründung, jede Änderung im Audit-Log, im Prüfbericht ausgewiesen
  («2 bestätigt, 1 verworfen, 0 offen»). Grundlage für Statistik «welche
  Regel wird oft verworfen» und damit für gezieltes Nachschärfen.
- **Prüfqualität:** je Regel bestätigt/verworfen der letzten 90 Tage mit
  den letzten Begründungen; Regeln mit vielen verworfenen Befunden werden
  markiert. Macht im Pilot messbar, wo die Prüfung danebenliegt.
- **MWST-Prüfung ohne Zwischensumme:** Positionen = Total − MWST → netto,
  MWST wird nachgerechnet; Positionen = Total → «inkl. MWST». Sonst nichts
  hergeleitet.
- **In der KI-Analyse:** Rechnungsfelder im Prompt v2.2, Befunde in der
  Befundliste, Abschnitt «Rechnungsprüfung» in der Prüfansicht,
  sechster Demo-Fall.

### Korrigierte Fehler (gefunden durch echte Läufe)
- Anthropic lehnte jede Analyse ab (16-Union-Grenze; später «Grammatik zu
  gross») – Schema umgebaut, live geprüft, Form per Test fixiert.
- Korrekte Formularzitate galten als «nicht belegt» (Text ohne
  Beschriftungen in der Prüfung).
- Übersetzte Werte (Prompt verlangt jetzt Quellsprache).
- Testdaten mit Widersprüchen (PLZ/Ort, MWST-Rundung, Kaufquittungen).
- `DUPLICATE_LINE_ITEM` meldete Offerten-Positionen als Doppelverrechnung.
- Neue npm-Sicherheitshinweise (cross-spawn kritisch) – Lockfile aktualisiert.
- Rechnung ohne Zwischensumme mit falscher MWST (8.1 % auf CHF 1'372.50
  als CHF 30.20) blieb ohne Befund – im eigenen E2E-Fall bemerkt, behoben.

## 3. Tests und Benchmarks (tatsächlich gelaufen)

| Prüfung | Ergebnis |
|---|---|
| Unit + Integration (Stand #38) | 682/682 |
| E2E Prüfbericht (Inhalt, Audit-Log, Druckansicht, Kunde 404, fremder Mandant 404) | bestanden; Gegenprobe ohne Kundensperre → rot |
| E2E Befunde bestätigen/verwerfen (UI, Begründung, Bericht, Leserolle 403) | bestanden |
| Sicherheits-Mutationstests | 69/69 (neu: Mandantenfilter, gelöschte Fälle, Selbsttreffer bei Rechnungsduplikaten; Befund-Bewertung; Prüfqualität) |
| Migrationen | 13 auf leerer Datenbank angewendet, keine Abweichung zum Schema |
| Typecheck / Lint | ok / 0 Fehler (8 Warnungen, unverändert) |
| Produktionsbuild + Demo-Szenario im Build | ok, Ansicht per Screenshot kontrolliert |
| Rechnungs-Benchmark, Regeln (36 Fälle, ohne KI) | Precision/Recall 100 %, 0 Fehlalarme, 12/12 Vergleiche, 2/2 Duplikate |
| Rechnungs-Benchmark, Kette mit Simulation (36) | 100 % / 100 %, 0 Fehlalarme, 630/630 Zahlen |
| **Live Sonnet 5.5, Rechnungen (5)** | 4/4 Fehler, 0 Fehlalarme, 65/65 Zahlen, ~USD 0.25 |
| **Live Sonnet 5.5, Offerte ↔ Rechnung (5)** | 5/5 Vergleiche exakt, 0 Fehlalarme, 133/133 Zahlen, ~USD 0.31 |
| Schadenfall-Benchmark live (5, Prompt v2.1) | 0 Fehlalarme, Empfehlung exakt 3/5 (2 Auslegungsfragen offen) |

Die Live-Werte sind **Proben mit je 5 synthetischen Fällen**, keine
Aussage über reale Rechnungen. Kein 60-Fälle-Lauf (nicht freigegeben).

## 4. Wirtschaftliche Wirkung (Einschätzung, nicht gemessen)

- **Verkaufsargument:** «Jede Handwerkerrechnung nachgerechnet und mit der
  Offerte verglichen, jede Zahl mit Fundstelle» ist konkret, vorführbar
  (Demo-Fall 6) und für Schadenleiter sofort verständlich.
- **Kosten pro Prüfung:** heute rund USD 0.05 je Fall mit Sonnet 5.5,
  davon ~80 % Ausgabe-Tokens für Zusammenfassung und Antwortentwurf.
  Ein schlanker, eigener Extraktionsaufruf nur für Rechnungen (kleineres
  Modell möglich) dürfte die Kosten pro Rechnung deutlich senken – messen,
  bevor versprochen.
- **Marge:** die Prüflogik selbst skaliert praktisch kostenlos; Kosten
  entstehen nur beim Lesen.
- Keine Aussagen zu Einsparungen beim Kunden: dafür braucht es einen Pilot
  mit echten (anonymisierten) Rechnungen und Vergleich zur heutigen Prüfung.

## 5. Offene Punkte und Risiken

- **Gescannte Rechnungen** (ohne Textebene) werden nicht nachgerechnet –
  heute nur Text-PDFs. Für Kunden mit vielen Scans braucht es OCR mit
  Layout oder bestätigte Vision-Werte mit Kennzeichnung.
- **QR-Code-Bild** wird noch nicht dekodiert (Inhalt wird geprüft, wenn
  vorhanden); Entscheid über eine Bibliothek offen.
- Prüfbericht als druckbare Seite (PDF über den Browser, kein
  Serverversand); kein automatischer Versand an Dritte.
- Prüfqualität zählt nur bewertete Befunde; wie viele Befunde unbewertet
  bleiben, zeigt sie noch nicht.
- **Referenzpreise** (ist der Stundenansatz marktüblich?) – bewusst nicht
  gebaut; nur über Partner/Datenlizenz sinnvoll.
- Synonyme ohne gemeinsame Wörter werden nicht zugeordnet (als «neu /
  nicht verrechnet» ausgewiesen).
- Datenstandort: Anthropic meldet die Verarbeitung als «global»; vor echten
  Daten klären (siehe Bedrock Zürich / Vertrag).
- Zwei Auslegungsfragen aus dem Schadenfall-Benchmark (Kaufpreis als
  Forderung bei Diebstahl; Empfehlung bei unbelegter Betragsdifferenz).

## 6. Was als Nächstes den grössten Mehrwert schafft

1. **PRs #29–#38 freigeben und mergen** (Reihenfolge oben).
2. **Schlanker Extraktionsaufruf** nur für Rechnungen, mit Kostenmessung
   (Sonnet 5.5 vs. Haiku 5.5 auf dem Rechnungs-Benchmark; kleine bezahlte
   Probe, nur mit Freigabe).
3. **Pilot vorbereiten:** 20–50 anonymisierte Rechnungen eines
   Schadenregulierers; erst daran Genauigkeit und Nutzen messen – die
   Prüfqualität zeigt dann direkt, welche Regeln nachgeschärft werden
   müssen.
