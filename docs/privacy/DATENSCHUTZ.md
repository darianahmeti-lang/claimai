# Datenschutz: technische Umsetzung und offene Punkte

Stand Phase 6 (27.11.2026). Dieses Dokument beschreibt, was die Software
ClaimAI technisch tut, um Personendaten zu schützen, und was ausserhalb der
Software entschieden, vereinbart oder rechtlich geprüft werden muss.

> **Kein Rechtsgutachten, keine Konformitätsaussage.** Ob ein Einsatz von
> ClaimAI dem Schweizer Datenschutzgesetz (DSG) oder anderen Regeln genügt,
> hängt vom Betrieb, den Verträgen und der Organisation des Versicherers
> ab und muss von Fachpersonen geprüft werden. Hier steht nur, was der
> Code tut – jeweils mit Fundstelle und Test.

Legende: **umgesetzt** = im Code vorhanden und durch Tests geprüft ·
**Betrieb** = muss beim Aufsetzen konfiguriert werden · **extern** = braucht
Entscheid, Vertrag oder rechtliche Prüfung ausserhalb der Software.

## 1. Rollen

| Thema | Stand |
|---|---|
| Der Versicherer (Mandant) entscheidet über Zweck und Mittel der Bearbeitung seiner Schadenfälle | **extern**: in Vertrag festhalten; der Versicherer ist in der Regel verantwortlich, der Betreiber von ClaimAI Auftragsbearbeiter |
| Auftragsbearbeitungsvertrag mit jedem Kunden | **extern**: Vorlage `data-processing-agreement.md`, rechtlich zu prüfen |
| Unterauftragsbearbeiter (Hosting, E-Mail, KI, Cloudflare, ggf. Stripe) | **extern**: Liste `subprocessors.md` mit den tatsächlich gewählten Anbietern, Regionen und Verträgen füllen |

## 2. Welche Personendaten ClaimAI bearbeitet

| Personen | Daten | Wo |
|---|---|---|
| Meldende Personen / Versicherte | Name, E-Mail, Telefon, Adresse, Policennummer, Schadenbeschreibung, Ort, Datum, Beträge, Nachrichten, hochgeladene Dokumente und Fotos | Datenbank (`Customer`, `Claim`, `Message`), Dokumente im privaten Objektspeicher |
| | **Oft besonders schützenswerte Daten**: Arztberichte, Unfallfotos, Polizeirapporte (Gesundheit, Strafverfahren) | in Beschreibung, Nachrichten und Dokumenten – ClaimAI erkennt das nicht automatisch |
| Mitarbeitende des Versicherers | Name, E-Mail, Rolle, MFA-Status, Anmeldezeitpunkte; IP-Adresse und Browser der Sitzung | `User`, `Membership`, `Session`, `AuditLog` |
| Technisch | IP-Adressen (Rate Limits, kurzlebig in Redis; Audit-Einträge), Fehler-Logs ohne Inhalte | Redis, Audit-Log, Logs |

**extern**: Verzeichnis der Bearbeitungstätigkeiten des Versicherers;
Datenschutz-Folgenabschätzung (Vorlage `dpia-template.md`) – bei Gesundheitsdaten
und KI-Einsatz voraussichtlich angezeigt, rechtlich zu beurteilen.

## 3. Datenminimierung

| Massnahme | Stand | Code / Test |
|---|---|---|
| Kundinnen und Kunden sehen nur freigegebene Felder ihres eigenen Falls (keine internen Notizen, KI-Analysen, Reserven, Priorität, Mitarbeiterdaten) | umgesetzt | `customerClaimView`, `customerClaimListItem` (`claim-service.ts`); `security-hardening`, `portal-scope` (E2E); Mutationen `S2-*` |
| Die Rückfrage-Seite ohne Konto zeigt nur Versicherer, Schadennummer, Art, Datum und die an die Person gerichteten Nachrichten | umgesetzt | `claimantPageData`; `claimant-and-members`, `claimant-requests` (E2E) |
| Webhooks enthalten keine Personendaten (nur Fall-ID, Nummer, Status) | umgesetzt | `claimEventData`; `tenant-admin-services` |
| An die KI gehen keine Namen, E-Mails, Telefonnummern oder Adressen aus den Stammdaten | umgesetzt | `src/ai/analysis/prompts.ts` (nur Schadenart, Datum, Ort, Betrag, Beschreibung, Policendaten, Dokumenttext/-bilder) |
| Freitext und Dokumente an die KI können trotzdem Namen und Gesundheitsdaten enthalten (keine automatische Pseudonymisierung) | **extern** | Entscheid, ob das zulässig ist, oder Pseudonymisierung als Anforderung |
| E-Mail-Adressen in Audit-Einträgen und Logs maskiert (`r***@example.ch`), auch in Fehlertexten von Mailservern und SSO, im Worker-Log und im Fehlergrund, den die Job-Warteschlange (Redis) speichert; Dateinamen nicht geloggt, nur bekannte Dateitypen (`pdf`, `jpg` …, sonst `other`). Die Domain bleibt sichtbar; bei privaten Domains kann sie eine Person erkennbar machen | umgesetzt | `src/lib/privacy.ts`; `privacy.test`, `email-masking.integration`; Mutationen `D16`, `D17` |
| Logs ohne Passwörter, Tokens, Schlüssel, Beschreibungen, Dokumenttext | umgesetzt | `src/lib/logger.ts` (Schlüsselliste) |

## 4. Zugriffskontrolle

| Massnahme | Stand | Code / Test |
|---|---|---|
| Mandantentrennung: Mandant nur aus Sitzung + aktiver Mitgliedschaft, API-Key oder Rückfrage-Token; jede Abfrage mit `tenantId` | umgesetzt | `requireTenantContext`; `tenant-context.integration`, `tenant-isolation`; Mutationen `T1`–`T4`, `S1`, `W*`, `R1` |
| Rollen (Admin, Manager:in, Sachbearbeitung, Revision, Nur lesen, Kunde) mit serverseitiger Prüfung je Route | umgesetzt | `docs/TEST_MATRIX.md` (Rollen × Funktionen) |
| MFA Pflicht für Admins in Produktion, optional für alle; SSO je Mandant | umgesetzt | `mfa-policy.ts`, `docs/SSO.md`; `mfa`, `sso` (E2E) |
| Sitzungen enden nach Inaktivität, bei Widerruf, Deaktivierung und Kontolöschung | umgesetzt | `session.ts`; `session.integration`; Mutationen `S7-*` |
| Offboarding: Mitarbeitende deaktivieren | umgesetzt | `setMemberActive`; `claimant-and-members` |
| Jeder Zugriff auf ein Dokument wird protokolliert | umgesetzt | `DOCUMENT_DOWNLOADED`; `document-access` |
| Wer beim Versicherer welche Rolle bekommt, regelmässige Überprüfung der Zugänge | **extern** | Prozess beim Versicherer |
| Zugriff des Betreibers auf Produktionsdaten (Datenbank, Logs) | **Betrieb/extern** | Zugriffskonzept und Protokollierung der Infrastruktur |

## 5. Löschung und Aufbewahrung

Löschkonzept der Software (`src/jobs/handlers/retention-cleanup.ts`,
`src/services/privacy-service.ts`):

| Was | Auslöser | Sofort | Nach 30 Tagen Karenzfrist |
|---|---|---|---|
| Fall | Löschantrag (nur abgeschlossene, archivierte oder abgelehnte Fälle; der Status wird in der Transaktion erneut geprüft) oder Ablauf der Aufbewahrung | aus allen Ansichten entfernt, Dokumente ebenso | endgültig gelöscht mit Dateien, Dokumenten, Nachrichten, KI-Analysen, Statusverlauf, Regelergebnissen, Rückfragen, Benachrichtigungen, E-Mail-Einträgen; in den Audit-Einträgen zum Fall werden frei formulierte Begründungen (Statuswechsel, Überstimmen der KI-Analyse) entfernt |
| Person (Kunde) | Löschantrag (abgelehnt, solange ein Fall der Person offen ist; in der Transaktion mit Sperre auf den Datensatz erneut geprüft) | ausgeblendet, ihre abgeschlossenen Fälle ebenso; ein Portal-Zugang (Rolle Kunde) endet in diesem Mandanten, das Konto wird gelöscht, sofern es keine andere aktive oder offene Mitgliedschaft hat und kein Plattform-Admin ist | gelöscht; solange noch Fälle darauf verweisen: anonymisiert (Name, E-Mail, Telefon, Adresse, Ort, PLZ, Land) und Policen gelöscht – aber erst, wenn kein Fall der Person mehr in Bearbeitung ist; gelöscht, sobald keine Fälle mehr verweisen. Eine Police, auf die der Fall einer anderen Person verweist (gleiche Policennummer), geht an diese Person über |
| Dokument | Löschantrag oder Ablauf der Dokument-Aufbewahrung | ausgeblendet | Datei und Eintrag gelöscht |
| Konto | eigener Löschantrag (nicht als letzter aktiver Admin) | keine Anmeldung mehr | anonymisiert, Sitzungen und Einmal-Links gelöscht, Mitgliedschaften deaktiviert; die Verknüpfung zu einem Kundendatensatz wird gelöst (dieser gehört dem Versicherer und folgt dessen Löschung) |
| E-Mail-Einträge (Empfängeradresse) | 90 Tage nach Erstellung, unabhängig vom Status | – | gelöscht |
| Datenexporte (Datei mit allen Daten einer Person) | Ablauf des Download-Links (24 h) | – | Datei im Speicher gelöscht |
| Audit-Einträge eines Mandanten | Ablauf der Audit-Aufbewahrung des Mandanten | – | gelöscht |
| Audit-Einträge ohne Mandant (z. B. Fehlanmeldungen mit IP-Adresse) | 365 Tage | – | gelöscht |
| Dateien in der Ablage | mit dem Fall, Dokument oder Export (oben) | – | gelöscht. In der versionierten Ablage der Vorlage (AWS S3) bleibt die Datei als alte Version wiederherstellbar und wird nach `deleted_file_version_days` (Standard 30 Tage) endgültig entfernt (Lifecycle-Regel in `infrastructure/terraform-aws/main.tf`, nicht mit `terraform validate` geprüft) |

**Untergrenze der Fristen:** Die Aufbewahrung von Fällen, Dokumenten und
Audit-Einträgen beträgt je Mandant mindestens 365 Tage. Die API lehnt kürzere
Werte ab, der Aufbewahrungs-Job wendet nie kürzere an – auch nicht auf früher
gespeicherte. So kann ein einzelnes (übernommenes) Admin-Konto nicht alle
abgeschlossenen Fälle und das Audit-Log in einem Tag löschen lassen. Die
Untergrenze ist eine technische Schutzmassnahme, keine rechtliche Aussage.

Das Löschen von Fällen, Dokumenten, Personen und Konten wird im Audit-Log
festgehalten; das Ablaufen von E-Mail-Einträgen, Exportdateien und
Audit-Einträgen nicht. Ein Fehler bei einem Datensatz hält den Job nicht an,
er wird geloggt und beim nächsten Lauf erneut versucht. Platzhalter-Adressen
anonymisierter Datensätze enthalten einen Zufallsteil und sind für
Registrierung und Einladungen gesperrt. Tests: `retention-cleanup.integration`,
`privacy-service.integration`, `retention-settings.test`; Mutationen
`D1`–`D15`, `S1`, `S15`.

| Offener Punkt | Stand |
|---|---|
| Aufbewahrungsfristen (Standard 10 Jahre für Fälle, Dokumente, Audit; mindestens 365 Tage) je Mandant festlegen; gesetzliche Mindestfristen der Versicherung beachten | **extern**: Fristen sind pro Mandant einstellbar (`claimRetentionDays` u. a.), die richtigen Werte muss der Versicherer bestimmen |
| Backups: gelöschte Daten bleiben bis zum Ablauf der Backup-Aufbewahrung in Sicherungen (Datenbank 14 Tage laut Vorlage, Dateiversionen 30 Tage) | **Betrieb/extern**: Fristen festlegen und gegenüber Betroffenen offenlegen (`BACKUP_AND_DR.md`) |
| Die Dokument-Aufbewahrung gilt auch für Dokumente noch offener Fälle | bewusst so belassen (bisheriges Verhalten); mit der Untergrenze von 365 Tagen nur bei sehr lange offenen Fällen relevant – **extern** zu entscheiden |
| Rechtliche Sperre (Legal Hold) für einzelne Fälle | **nicht umgesetzt**: Aufbewahrungsautomatik muss bei Bedarf manuell angehalten werden |
| Audit-Einträge enthalten Personenbezug (Benutzer-IDs, IP-Adressen, maskierte E-Mails) und bleiben bis zur Audit-Frist (ohne Mandant 365 Tage) | **extern**: Fristen gegen Nachweispflichten abwägen |

## 6. Auskunft und Datenexport

| Thema | Stand |
|---|---|
| Angemeldete Personen können einen Export ihrer Daten anfordern (JSON, befristeter Download) | umgesetzt (`privacy/export`, `export-generate.ts`) |
| Meldende Personen ohne Konto: Auskunft über einen bestimmten Fall | **teilweise**: Mitarbeitende sehen alle Daten im Fall; ein Export «alle Daten zu dieser Person» per Knopfdruck fehlt – Auskunftsbegehren derzeit manuell |
| Umfang der Auskunft (z. B. interne Notizen, KI-Einschätzungen zu einer Person) | **extern**: rechtlich zu klären |
| Berichtigung | Mitarbeitende können Fall- und Kundendaten bearbeiten; ein eigener Berichtigungsablauf für Betroffene fehlt |

## 7. Dokumente

| Massnahme | Stand | Code / Test |
|---|---|---|
| Typprüfung am Dateiinhalt, gefährliche Endungen gesperrt, Grösse vor dem Lesen begrenzt | umgesetzt | `file-validation.ts`; Route-Test |
| Malware-Scan vor Freigabe, fail-closed | umgesetzt | `malware-scan.ts`; `malware-scan.clamav.test`, `document-access`; Mutationen `S14`, `F4` |
| Private Ablage, Zugriff nur über kurzlebige signierte URLs oder Streaming nach Berechtigungsprüfung | umgesetzt | Download-Route; `document-preview` (E2E) |
| Vorschau im Browser nur PDF/JPEG/PNG, mit eigener CSP | umgesetzt | `document-preview` (E2E) |
| Verschlüsselung der Ablage im Ruhezustand | **Betrieb** | Bucket-Verschlüsselung beim Cloud-Anbieter |
| Bewertung einzelner Befunde (bestätigt/verworfen, Begründung als Freitext, prüfende Person): nur Mitarbeitende mit Bearbeitungsrecht, mandantengetrennt, mit Fall bzw. Analyse gelöscht (Kaskade); die Begründung im Audit-Eintrag wird beim endgültigen Löschen des Falls entfernt (wie beim Überstimmen der KI); wird die Person gelöscht, bleibt die Bewertung ohne Personenbezug | umgesetzt | `FindingReview`; `finding-review.integration`; Mutationen `R1`–`R3` |
| Prüfqualität: Zählungen je Regel und die letzten drei Begründungen fürs Verwerfen (Freitext) der letzten 90 Tage; nur Admin, Manager, Auditor des eigenen Mandanten, ohne gelöschte Fälle | umgesetzt | `finding-review-stats.integration`; Mutationen `Q1`–`Q2` |
| Prüfbericht je Fall (Druck/PDF im Browser, keine Speicherung auf dem Server): nur Mitarbeitende, jedes Öffnen als `DATA_EXPORTED` im Audit-Log | umgesetzt | E2E `ai-analysis`, `portal-scope` |
| Inhalt des Swiss QR Codes einer Rechnung (Konto, Empfänger, Betrag, Referenz, ggf. Zahlungspflichtiger): lokal ohne KI gelesen, am Dokument gespeichert und gelöscht wie der extrahierte Text (nach der Sperrfrist endgültig mit dem Dokument), in Logs geschwärzt; nicht an KI-Anbieter gesendet | umgesetzt | `Document.qrBillPayload`; `qr-reader`, `invoice-duplicates.integration` |
| Fingerabdrücke von Rechnungen (UID/IBAN des Rechnungsstellers + Rechnungsnummer, normalisiert) für die Suche nach doppelt eingereichten Rechnungen: kein Dokumentinhalt, nur im eigenen Mandanten abgeglichen, gelöschte Fälle ausgenommen, mit Dokument bzw. Fall gelöscht (Kaskade) | umgesetzt | `InvoiceFingerprint`; `invoice-duplicates.integration`; Mutationen `I1`–`I3` |

## 8. KI

| Thema | Stand |
|---|---|
| Die KI entscheidet nie: sie macht Vorschläge, Menschen entscheiden; jeder Entscheid wird protokolliert | umgesetzt (`docs/AI.md`; ein Entscheid pro Lauf, Mutation-geprüfte Regeln in Phase 2) |
| Standardmässig Mock-Anbieter; in diesem Projekt wurden keine echten KI-Aufrufe gemacht | umgesetzt (`AI_PROVIDER=mock`) |
| OpenAI-Anfragen mit `store: false` | umgesetzt (`openai-provider.ts`) |
| Übermittlung an einen KI-Anbieter, möglicherweise ins Ausland; Gesundheitsdaten in Dokumenten | **extern**: Zulässigkeit, Vertrag mit dem Anbieter (keine Nutzung für Training, Aufbewahrung, Region), Information der Betroffenen. `AI_PROVIDER_REGION` und `AI_DATA_RETENTION_MODE` beschreiben die Absicht, erzwingen sie aber nicht |
| Region der Daten je Mandant (`Tenant.dataRegion`, Standard CH) | Feld vorhanden; die tatsächliche Region bestimmt der Betrieb (Hosting, KI-Anbieter) – **Betrieb/extern** |

## 9. Übermittlung an Dritte

| Empfänger | Daten | Stand |
|---|---|---|
| E-Mail-Anbieter | Empfängeradresse, Betreff mit Schadennummer, Inhalt der Benachrichtigung bzw. Rückfrage mit Link | **Betrieb/extern**: Anbieter, Region, Vertrag |
| KI-Anbieter | siehe Abschnitt 8 | **extern** |
| Webhook-Empfänger des Versicherers | nur Fall-ID, Nummer, Status | umgesetzt; Empfänger wählt der Versicherer |
| Cloudflare (Turnstile, WAF) | Anfrage-Metadaten | **Betrieb/extern** |

## 10. Protokollierung und Nachvollziehbarkeit

| Massnahme | Stand |
|---|---|
| Audit-Log für sicherheitsrelevante und fachliche Aktionen (Anmeldung, Rollen, Fallstatus, Entscheide, Dokumentzugriffe, Rückfragen, Löschungen, verweigerte Zugriffe) | umgesetzt (`audit-service.ts`); Einträge pro Mandant, über die API nicht änderbar; die Audit-Frist lässt sich nicht unter 365 Tage setzen |
| Strukturierte Logs ohne Inhalte | umgesetzt (`logger.ts`) |
| Zentrale Log-Ablage, Aufbewahrung, Alarmierung | **Betrieb** (`PRODUCTION_READINESS.md`) |
| Meldung von Datensicherheitsverletzungen | **extern/Betrieb**: Prozess `INCIDENT_RESPONSE.md` |

## 11. Zusammenfassung der externen Punkte

1. Auftragsbearbeitungsvertrag und Liste der Unterauftragsbearbeiter mit echten Anbietern.
2. Datenschutz-Folgenabschätzung (Gesundheitsdaten, KI).
3. Zulässigkeit und Vertrag für die Übermittlung an einen KI-Anbieter (inkl. Ausland, Training, Aufbewahrung); ggf. Pseudonymisierung als Anforderung.
4. Aufbewahrungsfristen je Versicherer; Backup-Frist; Legal Hold.
5. Umfang und Ablauf von Auskunftsbegehren meldender Personen.
6. Information der Betroffenen (Datenschutzerklärung, Vorlage `privacy-policy.md`).
7. Externer Penetrationstest vor Echtdaten (`SECURITY_AUDIT.md`).
