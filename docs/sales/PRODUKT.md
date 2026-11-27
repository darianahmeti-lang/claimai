# ClaimAI – Produktbeschreibung

Stand 27.11.2026. Diese Unterlage beschreibt, was die Software heute kann.
Sie nennt keine Kunden, Referenzen, Partnerschaften, Zertifizierungen oder
Einsparzahlen, weil es dafür keine Grundlage gibt. ClaimAI wurde bisher nur
mit synthetischen Daten betrieben.

## Worum es geht

ClaimAI ist eine Software für Schweizer Sachversicherer und ihre
Schadenabteilungen. Sie nimmt Schadenmeldungen entgegen, prüft die
mitgeschickten Dokumente, bereitet jeden Fall mit einer KI-gestützten
Vorprüfung auf und unterstützt die Sachbearbeitung bis zum Abschluss.

**Die KI entscheidet nie.** Sie schlägt nächste Schritte vor und zeigt, worauf
sie sich stützt. Ob ein Schaden genehmigt, abgelehnt oder bezahlt wird,
entscheidet immer ein Mensch; jeder Entscheid wird mit Person und Zeitpunkt
protokolliert.

## Für wen

- Schadenabteilungen von Sachversicherern (Haushalt, Gebäude, Fahrzeug,
  Reise, Haftpflicht u. a.)
- Rollen: Administration, Manager:in, Sachbearbeitung, Revision, Nur lesen,
  Versicherungsnehmende (Portal)

## Funktionen

### Schadenmeldung

- Öffentliches Meldeformular ohne Konto, Schritt für Schritt, mit
  Dokumenten-Upload; Schutz gegen automatisierte Einreichungen (Turnstile)
- Erfassung durch die Sachbearbeitung in der App
- Sofortige Schadennummer auf der Bestätigungsseite, Benachrichtigung des Teams per E-Mail (eine Eingangsbestätigung per E-Mail an die meldende Person gibt es nicht)

### Dokumente

- Typprüfung am Dateiinhalt (PDF, JPEG, PNG, HEIC), Grössenlimits
- Malware-Scan vor jeder Freigabe; ohne klares «sauber» bleibt ein Dokument
  gesperrt
- Textauszug aus PDFs mit Textebene; Scans und Fotos gehen als Bild an das KI-Modell, sofern es Bilder liest (eine eigene Texterkennung/OCR ist nicht eingebaut)
- Vorschau im Browser mit eigener Sicherheitsrichtlinie, jeder Zugriff
  protokolliert

### KI-gestützte Vorprüfung

- Extrahiert Angaben (Datum, Ort, PLZ, Kanton, Policennummer, Kontrollschild,
  Rapportnummer, Beträge, Positionen) – **jeder Wert mit Fundstelle** im
  Dokument und Prüfstatus (bestätigt, abweichend, nicht belegt)
- Regelprüfungen ohne KI: fehlende Angaben, Betragsabweichungen, Datum vor
  dem Schadenereignis, Schadendatum ausserhalb der Policenlaufzeit, späte
  Meldung, doppelte Dokumente
- Leitplanken: Anweisungen an die KI in Dokumenten werden erkannt und
  gemeldet, nicht befolgt; Bankverbindungen und Links aus Dokumenten gehen
  nicht in Antwortentwürfe
- Empfehlung als nächster Schritt für Menschen («Ordentliche Prüfung»,
  «Prüfung mit besonderem Augenmerk», «Angaben nachfordern», «An Fachstelle
  übergeben»), mit Begründung und Antwortentwurf
- Fällt die KI aus, geht der Fall in die manuelle Prüfung; nichts bleibt
  hängen
- Anbieter wählbar (OpenAI, Anthropic) oder ohne externen Anbieter
  (Simulation); Messung auf 60 synthetischen Schweizer Fällen
  (`docs/AI_BENCHMARK.md`). **Mit einem echten KI-Anbieter wurde in diesem
  Projekt nicht gemessen.**

### Bearbeitung

- Fallliste mit Filtern (Status, Priorität, Schadenart, offen), Zuweisung,
  Dashboard
- Statusablauf mit Rollenrechten (z. B. Genehmigen nur Manager:in und
  Admin), Begründungspflicht wo nötig, Wiedereröffnen
- Reserven, genehmigter Betrag, Auszahlung markieren (keine Zahlung durch
  die Software)
- Rückfragen an die meldende Person per E-Mail-Link (ohne Konto, befristet,
  widerrufbar); Antworten und Dokumente landen im Fall
- Interne Notizen, Nachrichten an Versicherungsnehmende im Portal
- Regeln je Mandant (z. B. Priorität ab Betrag), lesbar als Sätze

### Verwaltung und Integration

- Mandantentrennung: jeder Versicherer sieht nur seine Daten
- Benutzerverwaltung mit Einladung, Rollen, Deaktivierung; MFA (Pflicht für
  Admins), Single Sign-on über OpenID Connect
- Webhooks (signiert) für Statusänderungen; REST-API mit OpenAPI-Beschreibung
  (`openapi/openapi.yaml`); API-Keys je Mandant mit Ablaufdatum, **nur lesend**
  (Fälle abrufen)
- Audit-Log für sicherheitsrelevante und fachliche Aktionen
- Datenschutz: Datenexport für Betroffene, Löschanträge, Aufbewahrungsfristen
  je Mandant, automatische Löschung/Anonymisierung (`docs/privacy/DATENSCHUTZ.md`)

## Nutzen (qualitativ)

- **Weniger Suchen:** Angaben aus Belegen stehen mit Fundstelle im Fall, statt
  dass sie aus PDFs zusammengesucht werden.
- **Auffälligkeiten früh sehen:** Abweichungen, fehlende Angaben und
  Laufzeitprobleme werden vor der ersten Bearbeitung markiert.
- **Rückfragen ohne Medienbruch:** Die meldende Person antwortet über einen
  Link, die Antwort ist direkt im Fall.
- **Nachvollziehbarkeit:** Wer wann was entschieden hat, ist im Audit-Log; die
  KI-Einschätzung und ein Widerspruch dazu bleiben im Fall.

Wie viel Zeit das in einer konkreten Schadenabteilung spart, ist nicht
gemessen. Ein Pilot mit synthetischen oder freigegebenen Daten wäre der Weg,
das herauszufinden (`GESCHAEFT.md`).

## Was ClaimAI nicht tut

- keine automatische Genehmigung, Ablehnung, Deckungszusage oder Zahlung
- keine Betrugsentscheidung über Personen
- keine Anbindung an Kernsysteme (Policen-, Zahlungssysteme) ab Werk; eine
  Police wird heute aus der Policennummer der Meldung angelegt. Laufzeit und
  Status, die die Deckungsprüfung liest, lassen sich bisher weder in der
  Oberfläche noch über die API pflegen
- kein SAML/SCIM, kein Legal Hold (siehe README «What's real vs. documented
  as a gap»)

## Weitere Unterlagen

- `DEMO.md` – Vorführung mit synthetischen Fällen
- `ARCHITEKTUR_SICHERHEIT.md` – Architektur, Sicherheit, Datenschutz
- `GESCHAEFT.md` – Pilot, Voraussetzungen, offene Punkte, häufige Fragen
