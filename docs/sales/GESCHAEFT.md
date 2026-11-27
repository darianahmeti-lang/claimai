# ClaimAI – Geschäftsunterlagen

Stand 27.11.2026. Bausteine für Gespräche mit Interessenten. Es gibt bisher
**keine Kunden, keine Referenzen, keine Partnerschaften und keine gemessenen
Einsparungen**; nichts davon wird hier behauptet. Kontakt zu Unternehmen wurde
im Rahmen dieser Arbeit nicht aufgenommen.

## Angebot: Pilot

Vorschlag für einen ersten Einsatz, bevor echte Daten verarbeitet werden:

1. **Vorführung** mit dem Demo-Mandanten (`DEMO.md`), synthetische Fälle.
2. **Pilot mit synthetischen oder anonymisierten Fällen** des Versicherers in
   einer eigenen Umgebung: Abläufe, Rollen, Regeln und Texte anpassen; die
   KI-Qualität auf eigenen (freigegebenen) Beispielen messen
   (`npm run ai:benchmark` mit eigenem Anbieter und Vertrag).
3. **Entscheid über echten Betrieb** erst nach den blockierenden Punkten der
   Go-Live-Checkliste (`docs/PRODUCTION_READINESS.md` §6), darunter
   Penetrationstest, Verträge und Datenschutz-Abklärungen.

Ziel des Pilots ist auch, den Nutzen messbar zu machen (z. B. Zeit bis zur
ersten Bearbeitung, Anteil Fälle mit Rückfrage). Solche Zahlen gibt es heute
nicht.

## Preise

In der Software sind Listenpreise hinterlegt (`src/lib/plans.ts`, Seite
`/pricing`): Starter CHF 499 und Professional CHF 1'499 pro Monat, Enterprise
nach Absprache, je mit Limits für Fälle, Benutzer und KI-Analysen. Diese Werte
stammen aus der ursprünglichen Produktspezifikation und sind **vom Betreiber
zu bestätigen**, bevor sie in einem Angebot verwendet werden. Kosten eines
KI-Anbieters sind darin nicht enthalten und hängen vom gewählten Anbieter und
Vertrag ab.

## Voraussetzungen beim Versicherer

| Thema | Was gebraucht wird |
|---|---|
| Ansprechpersonen | Fachlich (Schaden), IT/Integration, Datenschutz, Informationssicherheit |
| Daten | Für den Pilot synthetische oder freigegebene Beispielfälle |
| Identität | Optional ein OpenID-Connect-Anbieter für Single Sign-on |
| Integration | Optional: Fälle lesend über die API, Statusänderungen über Webhooks. Eine Schnittstelle für Policen-Stammdaten (Laufzeit, Status) fehlt noch und wäre für die Deckungsprüfung im Pilot zu bauen |
| Verträge | Auftragsbearbeitung, Unterauftragsbearbeiter, ggf. KI-Anbieter |
| Entscheide | Aufbewahrungsfristen, Region des Betriebs, Einsatz eines KI-Anbieters |

## Was der Betreiber vor einem echten Einsatz leisten muss

Auszug aus `docs/PRODUCTION_READINESS.md`: Infrastruktur aufsetzen und prüfen
lassen, Secrets verwalten, E-Mail-Versand und Malware-Scanner real prüfen,
Datenbank-Restore proben, Alarmierung einrichten, MFA für alle Admins,
externer Penetrationstest, Verträge und Datenschutz-Unterlagen.

## Häufige Fragen

**Entscheidet die KI über Schäden?** Nein. Sie schlägt nächste Schritte vor.
Genehmigen, Ablehnen und Auszahlen sind Handlungen von Personen mit der
passenden Rolle; die Software kennt keinen Weg, auf dem die KI das tut.

**Welche KI wird verwendet?** Wählbar: OpenAI, Anthropic oder keine (Simulation
ohne externen Aufruf). Ohne Vertrag mit einem Anbieter läuft die Software mit
der Simulation. In diesem Projekt wurden keine echten KI-Aufrufe gemacht.

**Gehen Personendaten an die KI?** Name, Adresse, E-Mail und Telefon aus den
Stammdaten nicht. Freitext und Dokumente können Personendaten enthalten; ob das
für einen bestimmten Anbieter zulässig ist, ist rechtlich zu klären
(`docs/privacy/DATENSCHUTZ.md` §8).

**Wo laufen die Daten?** Das bestimmt der Betrieb. Die Vorlage nutzt AWS
Frankfurt; eine Aussage zu Schweizer Hosting wird nicht gemacht.

**Ist ClaimAI zertifiziert?** Nein. Es gibt keine ISO-27001- oder
SOC-2-Zertifizierung und keine Bestätigung der DSG-Konformität. Die
umgesetzten Massnahmen sind dokumentiert und getestet
(`ARCHITEKTUR_SICHERHEIT.md`).

**Was passiert, wenn die KI ausfällt?** Der Fall geht in die manuelle
Prüfung; Meldung, Dokumente und Bearbeitung funktionieren ohne KI.

**Wie kommen wir an unsere Daten?** Über die REST-API (lesend mit API-Key) und
Webhooks; Betroffene können ihren Datenexport anfordern.
