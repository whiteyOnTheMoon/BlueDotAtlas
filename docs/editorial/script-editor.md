# Skripteditor mit Abschnittsregeneration (Roadmap 119)

Stand: 13.12.2026 · DEC-139 · Issue [#143](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/143) · Code: `@bluedotatlas/core/script-editor` (`script-editor-119-v1`), Studio-Schritt 5 `/admin/projects/<id>/studio/script-studio`

## Oberfläche

Schritt 5 „Script Studio“ zeigt die neueste Skriptfassung Szene für Szene. Eine Szene entspricht einem Abschnitt von `script.v1`. Zu jeder Szene gibt es:

- Titel, Status (Entwurf, Freigegeben, Neu prüfen), Dauer und These aus der Gliederung;
- je Segment ein beschriftetes Textfeld für den Sprechertext, die geschätzte Dauer, den Visual-Intent (116), die belegenden Claims und die offenen Befunde der Faktenprüfung (118);
- die Aktionen **Save text** (bei geändertem Text), **Approve scene n**, **Reopen scene n** und **Regenerate scene n**.

Oben stehen Version, Szenenzahl, geschätzte Laufzeit (117), Zahl der Freigaben und offenen Issues sowie die Laufzeit-Warnungen. Unter **Earlier versions** lässt sich jede frühere Fassung schreibgeschützt ansehen.

## Operationen

`POST /api/v1/projects/<id>/script/edit` mit `{ parentVersion, op }`:

| `op` | Wirkung |
| --- | --- |
| `{ op: 'edit_segment', segmentId, text }` | Ändert genau ein Segment. Eine freigegebene Szene geht dabei auf „Neu prüfen“. |
| `{ op: 'approve_section', sectionId }` | Gibt eine Szene frei. Das wird abgelehnt, solange die Szene offene Fakten-Issues hat (409 `open_issues`). |
| `{ op: 'reopen_section', sectionId }` | Nimmt die Freigabe zurück. Das ist nötig, bevor eine freigegebene Szene geändert, neu generiert oder entfernt werden kann. |

`POST /api/v1/projects/<id>/script/sections/<sectionId>/regenerate` mit `{ parentVersion, approvedMaxEur? }` erzeugt eine Szene neu. Grundlage ist ihr Gliederungskapitel mit dem Prompt `script.draft` (115), Budget- und Kostenregeln wie in 113. Die neue Szene behält Platz und ID und ist immer wieder ein Entwurf. Die Fassung erhält Herkunft `regenerated` und die zugehörige Generierung. Freigegebene Szenen lassen sich nicht neu generieren (409 `section_approved`). Die Komplett-Generierung (115) wird abgelehnt, solange Szenen freigegeben sind (409 `approved_sections_exist`).

Mit `mode: "expand"` (DEC-179) schreibt derselbe Endpunkt eine zu kurze Szene mit dem Prompt `script.expand` ausführlicher neu, aus denselben Fakten. Im Script Studio zeigt jede kurze Szene „short: X of ~Y words“, und **Lengthen N short scenes** erweitert alle kurzen, noch nicht freigegebenen Szenen nacheinander. **Approve all clean scenes (N)** gibt alle Szenen ohne offenen Faktencheck-Befund nacheinander frei.

Jede Aktion nennt die Fassung, auf der sie beruht. Eine neuere Fassung führt zu 409 `version_conflict`, und die Oberfläche lädt neu.

## Schutz freigegebener Szenen

Jede neue Fassung, egal über welchen Weg, durchläuft beim Speichern `approvalViolations(parent, next)` (in `saveScriptVersion`). Abgelehnt wird mit 409 `approved_section_protected`:

- eine freigegebene Szene, die ohne Wiedereröffnung geändert wurde;
- eine freigegebene Szene, die entfernt wurde;
- eine Szene, die im selben Schritt geändert und freigegeben wird;
- eine neue Szene, die direkt freigegeben ankommt.

Verglichen wird kanonisch, also unabhängig von der Schlüsselreihenfolge, die jsonb beim Zurücklesen ändert. Damit können weder ein veralteter Tab noch eine Regeneration oder ein API-Aufruf eine andere freigegebene Szene stillschweigend überschreiben.

## Nachweis

- Kern-Tests `packages/core/tests/script-editor-119.test.mjs`. Abnahmekriterium: Eine Änderung an Szene 4 lässt die freigegebenen Szenen 1–3, 5 und 6 bytegleich. Dazu kommen Tests zu veralteten Ständen, Entfernen, Regeneration und Schlüsselreihenfolge.
- E2E `scripts/check-script-editor-119.mjs` gegen den Produktions-Build mit lokalem Gemini-Ersatz (keine Kosten):
  - alle sechs Szenen werden in der Oberfläche freigegeben;
  - Szene 4 wird bearbeitet und neu generiert, die anderen Szenen bleiben identisch;
  - ein veralteter Stand, der Szene 2 ändert oder Szene 5 entfernt, wird abgewiesen;
  - die frühere Fassung ist sichtbar;
  - axe WCAG 2.1 AA meldet 0 schwere Verstöße.

## Grenzen

- Segmente lassen sich im Editor nicht hinzufügen, löschen oder umsortieren. Struktur kommt aus der Gliederung (114).
- Visual-Intents werden angezeigt, aber im Editor nicht bearbeitet (116 über die API).
- Die Bindung der Freigabe an Stimme, Medien und Render folgt in 120.
