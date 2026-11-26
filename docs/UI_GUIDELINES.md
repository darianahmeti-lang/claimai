# Oberfläche: Konventionen

Stand Phase 4 (26.11.2026). Gilt für den App-Bereich `/app/**`.

## Texte

- Sprache Deutsch (Schweizer Schreibweise, «ss», Anführungszeichen « »).
- Nie Codes aus der Datenbank anzeigen. Bezeichnungen kommen aus einer Stelle:
  - Status: `src/domain/claim-status-label.ts` (auch in API-Fehlermeldungen)
  - Rolle, Priorität, KI-Status, E-Mail-Status, Zugangsstatus: `src/domain/labels.ts`
  - Regeln als Satz: `describeRule` in `src/domain/rule-description.ts`
- «AI» (nicht «KI») in der Oberfläche, wie bisher durchgehend verwendet.
- «Offen» heisst überall: nicht abgeschlossen, archiviert, abgelehnt oder
  bezahlt (`TERMINAL_CLAIM_STATUSES`). Kennzahlen verlinken auf genau die
  Liste, die sie zählen.

## Rollen in der Oberfläche

- Schaltflächen nur für Rollen, die die Aktion auch ausführen dürfen
  (z. B. «Fall erfassen» nur Admin, Manager:in, Sachbearbeitung). Die Prüfung
  auf dem Server bleibt massgeblich; die Oberfläche vermeidet nur Sackgassen.
- Navigation je Rolle: `src/components/app-shell/nav-items.ts`.

## Layout und mobile Ansicht

- Ab `md` (768 px) Seitenleiste, darunter Menü-Schaltfläche mit `<dialog>`.
- Inhaltsspalte mit `min-w-0`; breite Tabellen scrollen in ihrem Container
  (`overflow-x-auto`), nie die ganze Seite. E2E prüft: kein horizontaler
  Überlauf bei 390 px.
- Abstände: `p-4` mobil, `p-6` ab `md`.

## Zugänglichkeit

- Sprunglink «Zum Inhalt springen» auf `main#inhalt`.
- Aktueller Menüpunkt mit `aria-current="page"`.
- Reiter nach WAI-ARIA (`tablist`/`tab`/`tabpanel`, Pfeiltasten, Home/End).
- Jedes Formularfeld hat ein Label (sichtbar oder `sr-only`).
- Diagramme: Werte als Text neben den Balken; Liniendiagramm mit Textzusammenfassung
  für Screenreader. Keine Information nur über Farbe.

## Zustände

- Laden: Skelett nur auf dem Dashboard (`dashboard/loading.tsx`). Kein
  Lade-Boundary über Seiten, die `notFound()` aufrufen: sonst kommt statt 404
  ein 200 (Next.js streamt ab dem Lade-Zustand).
- Fehler: `app/app/error.tsx` innerhalb des Layouts, mit `retry()` (lädt neu
  vom Server) und Fehlercode (Digest), ohne Details.
- Nicht gefunden: `app/app/not-found.tsx`; fremde und unbekannte Fälle sehen
  gleich aus.
- Leere Listen unterscheiden «noch nichts da», «nichts für diese Filter» und
  «Seite gibt es nicht».

## Prüfen

- `e2e/ui-navigation.spec.ts`: Menü mobil, Überlauf, Blättern, Filter, Rollen,
  Reiter per Tastatur, 404, Sprunglink.
- Screenshots Desktop (1440 px) und Mobil (390 px) vor einem PR mit
  Oberflächenänderungen ansehen.
