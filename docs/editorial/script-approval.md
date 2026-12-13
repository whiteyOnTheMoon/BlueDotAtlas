# Skriptfreigabe und Änderungsfolgen (Roadmap 120)

Stand: 13.12.2026 · DEC-140 · Issue [#144](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/144) · Code: `@bluedotatlas/core/script-approval` (`script-approval-120-v1`), Migration `0020_script_approvals_120`, API `/api/v1/projects/<id>/script/approval` und `/script/dependencies`

## ScriptApproval

Die redaktionelle Freigabe gilt immer für genau eine Skriptfassung und deren Inhalts-Hash (SHA-256). Sie wird im Script Studio (Schritt 5) erteilt: **Approve script version n**.

Voraussetzungen:

- alle Szenen sind freigegeben (119);
- kein Fakten-Issue ist offen (118).

Fehlt etwas, nennt die Oberfläche die Gründe und die API antwortet mit 409 `not_ready`.

Jede spätere Fassung, auch eine einzelne Textänderung, ist automatisch **nicht freigegeben**. Die Oberfläche zeigt dann „The approval of version n no longer applies“. Eine Freigabe kann mit Begründung (mindestens 5 Zeichen) zurückgezogen werden. Die Tabelle `script_approvals` ist append-only, es gilt die jüngste Entscheidung. Jede Entscheidung erzeugt das Audit-Ereignis `project.script_approval`.

## Abhängige Arbeit

Stimme (M10), Medienauswahl und Render melden über `POST /script/dependencies` (`kind` voice/media/render, `refId`, `scriptVersion`, optional `sectionIds`), aus welcher Fassung sie entstanden sind. Das geht nur für die neueste Fassung und nur, wenn diese freigegeben ist. Gespeichert wird ein Fingerabdruck:

| Art | Hängt ab von | Wird „Recheck“, wenn |
| --- | --- | --- |
| `voice` | Sprechertext ihrer Szenen | sich ein Wort der Szene ändert oder die Szene fehlt |
| `media` | Visual- und Animation-Intents ihrer Szenen | sich die Regie der Szene ändert |
| `render` | ganzes Skript | sich irgendetwas ändert |

Zusätzlich ist jede abhängige Arbeit „Recheck“, solange die aktuelle Fassung nicht freigegeben ist. Der Status wird bei jeder Abfrage neu aus der neuesten Fassung abgeleitet und nie gespeichert. Ein veralteter Status kann also nicht stehen bleiben. Die Tabelle `script_dependencies` ist append-only, Audit-Ereignis `project.script_dependency`.

**Abnahmekriterium:** Ein altes Voice-Audio wird nie automatisch für eine neue Textfassung freigegeben. Hat sich der Text seiner Szene geändert, bleibt die Aufnahme „Recheck“, auch nachdem die neue Fassung freigegeben ist. Nur eine neue Aufnahme (M10, 126/129) aus der neuen Fassung ist aktuell. Aufnahmen unveränderter Szenen bleiben aktuell.

## Nachweis

- Kern-Tests `packages/core/tests/script-approval-120.test.mjs`.
- Integrationstest `packages/db/tests/script-approvals-120.integration.test.ts`: Freigabe, veralteter Stand, Recheck auch nach erneuter Freigabe, Widerruf, Audit, append-only.
- E2E `scripts/check-script-approval-120.mjs` gegen den Produktions-Build mit lokalem Gemini-Ersatz (keine Kosten):
  - die Freigabe wird in der Oberfläche erteilt;
  - Voice-Takes für Szene 4 und Szene 1 sowie ein Render werden registriert;
  - nach Änderung von Szene 4 sind Freigabe, Take 4 und Render hinfällig;
  - nach erneuter Freigabe bleibt Take 4 „Recheck“, Take 1 ist aktuell;
  - axe WCAG 2.1 AA meldet 0 schwere Verstöße.

## Grenzen

- Die 070-Gating-Freigabe `approvals` (Scope `script`, pro Projektversion) bleibt unverändert. Die Verknüpfung mit Renderfreigabe und Gating folgt mit M10/M11, wenn Stimme und Render die Fingerabdrücke selbst melden.
- Für den VPS ist Migration 0020 nötig.
