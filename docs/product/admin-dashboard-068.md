# Admin-Dashboard mit Projektkarten (Roadmap 068)

> **Geändert (24.12.2026, DEC-181, Roadmap 159):** „+ Create New Video“ ist jetzt ein einzelner Knopf. Er legt einen Entwurf an und öffnet den [geführten Wizard](../product/guided-wizard-159.md) bei der Themenwahl. Titel und Thema folgen dort; Sprache, Ziellänge und Notiz bleiben in der Expertenansicht (Schritt „New Video“) änderbar.


Stand: 13.12.2026 · Entscheidung: DEC-099 · Seite: `/admin` (nur angemeldete Administratoren)

## Was die Seite zeigt

- **„+ Create New Video“** steht oben auf der Seite. Der Button legt nur einen privaten Entwurf an: ein Projekt, eine Version und sieben leere Wizard-Schritte. Danach springt die Seite zum neuen Projekt. Es wird **kein** Render-Job angelegt und kein externer Dienst aufgerufen.
- **Projektkarten** für bis zu 48 aktive Projekte. Archivierte Projekte stehen unter „All projects“. Die Karten sind nach letzter Änderung sortiert.

| Feld | Herkunft |
| --- | --- |
| Titel | Projekt |
| Status | Projektstatus (Draft, In progress, In review, Approved) |
| Thema | erste nicht leere Zeile der Notizen in Schritt 1 „New Video“, sonst „No topic yet“; ein eigenes Themenfeld kommt mit dem Wizard (069) |
| Zuletzt geändert | jüngster Zeitpunkt aus Projekt, Wizard-Schritten, letztem Render-Job und Videos (in UTC) |
| Rendertempo | letzter Render-Job der aktuellen Version: „No render yet“, „Render queued“, „Rendering · 42 %“, „Render failed at 67 %“ oder nach Erfolg „11.5 min per film minute“ (Einheit wie im 061-Benchmark) |
| Freigabestufe | höchste Stufe ohne Lücke: Script approved → Rights cleared → Render approved → Cleared to publish; ein veröffentlichtes Video zeigt „Published“ |
| Schnellzugriff | Open (Projekt), Studio (seit 069, vorher Wizard) und Video; „Video“ erscheint nur, wenn ein fertiger Film existiert |

Die Freigabestufen gelten als Leiter. Eine „publish“-Freigabe ohne Rechteprüfung und ohne Render-Freigabe wird **nicht** als „Cleared to publish“ angezeigt.

## Technik

- `@bluedotatlas/core` → `dashboard.ts`: reine Ableitungen (`approvalLevel`, `renderTempo`, `topicFromBrief`, `lastChanged`).
- `@bluedotatlas/db/api` → `listDashboard`:
  - nur lesend, fünf gebündelte Abfragen, begrenzt auf die Seitengröße;
  - liefert keine Speicherpfade, Manifeste oder Audit-Details.
- Die Seite wird auf dem Server gerendert. Fällt die Datenbank aus, erscheint ein verständlicher Hinweis statt einer Fehlerseite.
- Der Button verwendet die bestehende API `POST /api/v1/projects` mit Origin- und Sitzungsprüfung.

## Prüfung

- `packages/core/tests/dashboard-068.test.mjs`: Freigabeleiter, Rendertempo, Thema, Datum.
- `packages/db/tests/dashboard-068.integration.test.ts`:
  - Ein neues Projekt hat 0 Render-Jobs, auch nach dem Lesen des Dashboards.
  - Ein 10-min-Film mit 115 min Renderzeit ergibt „11.5 min per film minute“.
  - „publish“ ohne „render“ bleibt bei „Rights cleared“.
- `scripts/check-projects-031.mjs` führt in echtem Chromium auf 1440 px (dunkel) und 375 px (hell) diesen Ablauf aus:
  1. Anmelden und das Dashboard öffnen.
  2. Über „+ Create New Video“ ein Projekt anlegen; in der Datenbank stehen danach 0 Render-Jobs.
  3. Die neue Karte zeigt Status, Thema, Tempo und Freigabe.
  4. „Wizard“ und „Open“ führen auf die richtigen Seiten, auch beim Öffnen entsteht kein Render-Job.
  5. Nach dem Archivieren verschwindet die Karte.
  6. Auf 375 px gibt es keinen horizontalen Überlauf.
