---
name: claimai-security-check
description: Sicherheits-Checkliste für ClaimAI-Änderungen an Authentifizierung, Rollen, Mandantentrennung, Uploads, Webhooks, API-Keys, KI-Verarbeitung, Datenschutz oder Logging. Vor jedem PR mit solchen Änderungen anwenden, zusammen mit /security-review.
---

# Sicherheits-Checkliste ClaimAI

Jeden Punkt am konkreten Diff prüfen und im PR kurz festhalten, was geprüft
wurde. «Nicht betroffen» ist eine gültige Antwort, «vermutlich ok» nicht.

## Mandantentrennung
- [ ] Mandant nur aus `requireTenantContext()` / `apiKeyContext()`; keine
      `tenantId` aus Body, Query, Header oder Cookie übernommen (Ausnahme:
      aktiver Mandant nach Mitgliedschaftsprüfung).
- [ ] Jede Abfrage, jedes Update und jedes Delete per ID zuerst mit
      `{ id, tenantId }` gefunden; Beziehungen (claimId → documentId) mitgeprüft.
- [ ] Hintergrundjobs laden Datensätze mit `tenantId` aus den Job-Daten.
- [ ] Suche, Export, Statistik, Duplikaterkennung bleiben im Mandanten.
- [ ] Integrations- oder E2E-Test mit zwei Mandanten vorhanden.

## Rollen und Sichtbarkeit
- [ ] Schreibende Aktionen nur für `TENANT_ADMIN`, `MANAGER`, `CLAIMS_AGENT`
      (Entscheide/Freigaben: Management), nie für `AUDITOR`, `VIEWER`, `CUSTOMER`.
- [ ] `CUSTOMER` sieht nur eigene Fälle und nur freigegebene Felder: keine
      internen Notizen, KI-Analysen, Regelergebnisse, Reserven, Mitarbeiterdaten.
- [ ] Verweigerungen werden über die bestehenden Fehlerklassen beantwortet
      (keine internen Details in der Antwort).

## Eingaben und Ausgaben
- [ ] Zod-Validierung mit Längenlimits für alle Eingaben.
- [ ] Keine Raw-SQL mit Benutzerdaten; kein `dangerouslySetInnerHTML`.
- [ ] Uploads: Grösse vor dem Einlesen begrenzt, Typ über Dateiinhalt,
      Malware-Scan vor Freigabe, Speicherpfad aus UUID.
- [ ] Ausgehende Requests (Webhooks, OIDC) über SSRF-Schutz, ohne Redirects.

## Sitzungen und Auth
- [ ] Zustandsändernde Requests mit Cookie-Sitzung durchlaufen die CSRF-Prüfung.
- [ ] Rate Limits pro Konto, nicht nur pro IP; IP aus vertrauenswürdigem Proxy-Hop.
- [ ] Sicherheitsereignisse (Login, MFA, Rollen, Keys, Löschungen) im Audit-Log.

## KI
- [ ] Inhalte von Meldenden/Dokumenten nur in Datenblöcken, nie als Anweisung.
- [ ] Ausgaben schema-validiert, Belege geprüft, Leitplanken aktiv; keine
      Entscheidung, keine Deckungsaussage.
- [ ] Keine Inhalte (Beschreibung, Dokumenttext, Modellantwort) in Logs oder
      Fehlermeldungen.

## Datenschutz und Secrets
- [ ] Keine Secrets, Tokens oder echten Personendaten im Code, in Tests oder Logs.
- [ ] Neue personenbezogene Felder: Zweck, Aufbewahrung und Export/Löschung bedacht.
- [ ] Gitleaks/`npm audit` in CI grün.
