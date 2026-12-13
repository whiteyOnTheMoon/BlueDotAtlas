# 071 – Autosave-Anzeige, Versionen und Schutz vor Datenverlust

Stand: 13.12.2026 · DEC-102 · Issue [#95](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/95)

Abnahme: Nach einem Reload ist die zuletzt gespeicherte Projektfassung sichtbar.

## Speicheranzeige

**Kopfzeile des Studios.** Sie zeigt einen Punkt, einen Status und „Last saved <Datum, Uhrzeit>“. Die Zeit ist die jüngste Änderung über alle sieben Schritte. Mögliche Status:

| Zustand | Text |
| --- | --- |
| `saved` | All changes saved |
| `unsaved` | Unsaved changes · saving shortly (Autosave nach 800 ms) |
| `saving` | Saving… |
| `error` | Not saved · save failed |
| `conflict` | Not saved · changed in another tab |
| `readonly` | Read-only project |

Der Punkt unterscheidet die Zustände zusätzlich durch seine Form (voll, Ring, gestrichelt), nicht nur durch die Farbe.

**Editor.** Er nennt „Saved to database · revision N · <Zeit>“, sodass nach einem Reload Revision und Zeit der geladenen Fassung sichtbar sind.

Die Regeln stehen rein in `packages/core/src/autosave.ts`: `saveState`, `saveStateLabels` und `canLeaveWithoutLoss`.

## Versionen

Bestätigungen werden als Fassung festgehalten:

- **Einreichen zur redaktionellen Prüfung** legt automatisch eine Version an (`submitted`).
- **„Save as version“** hält den aktuellen Text fest (`checkpoint`, neue API-Aktion `{"expectedRevision":N,"action":"checkpoint"}`). Ist derselbe Text schon als Version vorhanden, ist der Button gesperrt und nennt den Grund. Die API antwortet dann idempotent ohne neue Revision.
- `regenerated` ist für spätere KI-Neufassungen reserviert und über die API nicht setzbar.
- Pro Schritt bleiben höchstens 20 Versionen in der vorhandenen Schritt-JSONB (`versions`), die ältesten fallen heraus. Es gibt **keine Migration**.
- **„Restore“** kopiert eine ältere Fassung in den Editor. Autosave speichert sie als neue Revision. Nichts wird überschrieben oder gelöscht.
- Eine Version ist **keine Freigabe**. Die Tabelle `approvals` bleibt unberührt.
- Das Audit-Log erhält nur `step.version_saved` mit Schritt, Revision und Anzahl, nie den Text.

## Kein Datenverlust beim Navigieren

- **Links im Studio** (Seitenleiste, Vor/Zurück, Checkliste, Dashboard, Projekte) speichern ausstehende Notizen zuerst („Saving before leaving…“) und navigieren danach. Eine Rückfrage kommt nur, wenn das Speichern scheitert (Konflikt, Fehler, abgelaufene Sitzung).
- **Tab schließen oder neu laden:** Der Browser fragt wie bisher nach (`beforeunload`). Verlässt man trotzdem die Seite, schickt `pagehide` die Notizen per `keepalive`-Request. Die Revisionsprüfung (409) gilt auch dafür.
- **Browser-Zurück oder Unmount:** Derselbe `keepalive`-Request greift. Das Ergebnis wird in den Studio-Zustand übernommen.

## Gesperrte Buttons (Korrektur aus der 070-Sichtung)

Gesperrte Buttons wirken nicht mehr wie gedimmte aktive Buttons. Sie haben:

- einen gestrichelten Rahmen,
- einen transparenten Hintergrund,
- Text in Grau (`--muted`),
- volle Deckkraft für gute Lesbarkeit.

„Start render“ trägt zusätzlich ein Schloss-Symbol und den Hinweis „Locked until every item below is resolved.“

## Nachweis

- **Unit-Tests** `packages/core/tests/autosave-071.test.mjs`: Versionen werden robust gelesen und auf 20 begrenzt, das Anhängen ist idempotent. Geprüft werden außerdem Status-Priorität und Texte sowie die API-Aktion `checkpoint`.
- **DB-Integration** `packages/db/tests/autosave-071.integration.test.ts`:
  - Checkpoint erzeugt eine Revision, ist idempotent und liefert bei veralteter Revision einen Konflikt.
  - Einreichen legt eine Version an, die Reihenfolge ist neueste zuerst.
  - Nach einer neuen Verbindung ist genau der letzte Stand sichtbar.
  - Das Audit-Log enthält keinen Text.
- **Chromium** `scripts/check-wizard-032.mjs`:
  - Tippen und sofort wegklicken speichert ohne Dialog, und die DB enthält den Text.
  - Beim Einreichen entsteht „Versions (1)“, nach „Save as version“ „Versions (2)“ mit gesperrtem Button samt Grund.
  - Nach einem Reload stehen dort „Saved to database · revision 5“, „Last saved“ und „Versions (2)“.
  - „Restore revision 3“ wird nach einem weiteren Reload als Revision 6 angezeigt.
  - Der gesperrte Render-Button ist gestrichelt, transparent und hat volle Deckkraft.
