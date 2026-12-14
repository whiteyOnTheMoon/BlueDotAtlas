# 106 – Rechte-Workflow und Blockierregeln

**Issue:** #130 · **Entscheidung:** DEC-156 · **Status:** zur Abnahme

## Zweck

Eine Datei darf nur dann in einen Film, wenn ihre Rechte geprüft sind und das Projekt sie ausdrücklich bestätigt hat. Die Bestätigung hält fest, auf welcher Lizenz, für welche Dateiversion und mit welcher Credit-Zeile sie erteilt wurde. Ändert sich etwas davon, gilt sie nicht mehr. Alles, was nicht ausdrücklich bestätigt ist, blockiert den Render (fail-closed).

## Zwei Stufen

| Stufe | Gilt für | Wo | Ergebnis |
| --- | --- | --- | --- |
| Rechtekette (097) | das Asset in allen Projekten | `asset_licenses`, Formular „Record license review“ im Detailpanel | Film-Gate: `cleared`, `unreviewed`, `blocked`, `rejected` |
| Projektrechte (106) | ein Asset in einem Projekt | `project_media_rights`, Knöpfe „Approve rights for this project“, „Mark as pending“, „Block for this project“ | `approved`, `pending`, `blocked` |

Die Projektfreigabe (104, „Approve for this project“) ist eine redaktionelle Auswahl. Erst danach erscheint der Abschnitt „Rights for this project“.

## Effektiver Status

| Lage | Status | Grund |
| --- | --- | --- |
| Rechte nicht geprüft oder keine Lizenz | `pending` | `rights_unreviewed` |
| Rechte gesperrt oder abgelehnt, Dateiversion oder Einsatz nicht abgedeckt | `blocked` | `rights_blocked` |
| keine Projektbestätigung | `pending` | `confirmation_missing` |
| als „pending“ markiert | `pending` | `confirmed_pending` |
| für das Projekt gesperrt | `blocked` | `confirmed_blocked` |
| neue Lizenzrevision nach der Bestätigung | `pending` | `license_changed` |
| andere Datei (SHA-256) nach der Bestätigung | `pending` | `file_changed` |
| Credit-Pflicht ohne Credit-Zeile | `blocked` | `credit_missing` |

Nur `approved` ohne Gründe ist im Film nutzbar. Dann wird die gespeicherte Credit-Zeile angezeigt.

## Regeln

- „Approve rights for this project“ ist nur möglich, wenn das Film-Gate (097) besteht. Sonst antwortet die API mit 409 `rights_not_cleared`.
- Anbieter-Dateien haben erst nach dem Cache (105) eine SHA-256 und sind vorher nicht freigebbar.
- Jede Entscheidung braucht eine Begründung (3–1000 Zeichen). Sie wird als neue Revision gespeichert (append-only, Trigger) und im Audit-Log als `project.media_rights` vermerkt.
- Die Datenbank lehnt `approved` ohne Lizenz, ohne Dateihash oder ohne nötige Credit-Zeile ab (CHECK `project_media_rights_approved`).
- Ab dem Projektstatus „in review“ sind die Entscheidungen gesperrt (409 `media_locked`).

## Blockierregeln

- **Render-Checkliste (Schritt 7, 070):** `project_media_blocked` („… selected clip is blocked for this project“) und `project_media_pending` („… wait for a rights confirmation“), beide mit Link zu Schritt 4.
- **Render-Endpunkt (046):** Solange ein freigegebenes Asset nicht effektiv bestätigt ist, wird kein Job angelegt (409 `project_media_rights`).
- **Galerie:** Jede Kachel zeigt den Projektstatus als Badge, die Summenzeile zeigt „project rights: x approved, y pending, z blocked“.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/media-rights` | alle freigegebenen Assets mit effektivem Status und Summe |
| `GET /api/v1/projects/<id>/media/<assetId>/rights` | Status und Verlauf eines Assets (404, wenn es nicht freigegeben ist) |
| `POST /api/v1/projects/<id>/media/<assetId>/rights` | `{ status, reason }`, genau diese zwei Felder; 201 |

Alles erfordert die Admin-Anmeldung, POST zusätzlich dieselbe Herkunft.

## Prüfung

- DB-Integrationstest `packages/db/tests/project-rights-106.integration.test.ts`: fail-closed, Snapshot, Lizenzwechsel, Append-only, CHECK, Audit, Sperre.
- Browser-Test `scripts/check-project-rights-106.mjs` (CI-Workflow 073): Lizenzprüfung im Formular, Projektfreigabe mit Credit, Sperre, Render-Checkliste, Lizenzwechsel, Schutzregeln, axe WCAG 2.1 AA.

## Betrieb

Auf dem VPS braucht es Migration 0029. Das geschieht im gemeinsamen Betreiberschritt mit 0026–0028 und `compose.media.yml` (siehe [deployment.md](../infra/deployment.md)).
