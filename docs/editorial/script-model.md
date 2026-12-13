# Skript- und Szenenmodell `script.v1` (Roadmap 112)

Stand: 13.12.2026 · DEC-132 · Issue [#136](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/136) · Code: `@bluedotatlas/core/script-model`, Tabelle `script_versions` (Migration 0016), API `/api/v1/projects/<id>/script`

Ein Skript ist eine **versionierte Fassung** je Projekt. Es verknüpft:

- Abschnitte (nach dem Template aus [111](script-structure.md));
- Sprechertext-Segmente;
- Visual- und Animation-Intents;
- Belegreferenzen auf geprüfte Claims (090–092);
- erwartete Dauer.

Beispiel: [`script.v1.example.json`](script.v1.example.json), synthetisch. Das JSON-Schema liefert `scriptDocumentJsonSchema()`.

## Aufbau

| Ebene | Felder | Bedeutung |
| --- | --- | --- |
| `ScriptVersion` (Dokument) | `schema: "script.v1"`, `projectId`, `title`, `language: "en"`, `basedOn {snapshotVersion, snapshotHash}`, `templateVersion`, `wordsPerSecond`, `sections[]` | Gebunden an den eingefrorenen TopicSnapshot (095), aus dem das Skript entstand |
| `Section` | `id`, `key` (hook/context/event/science/consequences/conclusion), `title`, `thesis`, `status` (draft/approved/needs_review), `segments[]` | Kapitel mit These (114) und Freigabestatus (119/120) |
| `NarrationSegment` | `id`, `text`, `sourceRefs[] {claimId, kind: fact/uncertainty/context}`, `expectedDurationSeconds`, `visualIntent`, `animationIntent` | Ein gesprochener Absatz mit seinen Belegen |
| `VisualIntent` | `kind` (footage/still/map/chart/diagram/timeline/text_card/brand), `subject`, `dataNeeds[]`, `sourceNeeds[]`, `tempo`, `variants[]` | Was gezeigt werden soll, nicht welche Datei (Auswahl: 054/M08) |
| `AnimationIntent` | `kind` (none/push_in/pull_out/pan/ken_burns/diagram_build/map_flight/chart_reveal/timeline_reveal), `note` | Bewegung/Aufbau, umgesetzt vom Renderer |

## Strikte Trennung von Text und Regie

- `text` ist **nur gesprochener Text**. Regieanweisungen im Text werden abgelehnt. Dazu zählen Klammern `[…]`, `{…}`, Markup, „cut to“, „fade …“, „b-roll“, „on screen“, „voice-over“, „SFX“, „zoom …“ und Zeilen wie `Visual:` oder `Shot:`.
- Regie steht nur in `visualIntent` und `animationIntent`. Der Renderer liest diese Daten. **Text zu ändern ändert keinen Rendercode.**
- `editSegmentText()` ändert genau ein Segment. Danach gilt:
  - Seine Dauer wird neu geschätzt.
  - Ein freigegebener Abschnitt geht auf `needs_review`.
  - Alle anderen Abschnitte bleiben unverändert, auch freigegebene.
  - Intents bleiben unverändert.
- `diffScripts()` zeigt geänderte, neue und entfernte Segmente und die betroffenen Abschnitte (Grundlage für 119/120).

## Speicherung

- `script_versions` ist **append-only**: Ein Trigger verbietet UPDATE und DELETE. Jede Speicherung ist eine neue Version mit:
  - Herkunft (`manual`, `generated`, `edited`, `regenerated`);
  - Notiz;
  - Snapshot-Version;
  - SHA-256 des kanonischen JSON;
  - Vorgängerversion.
- **Snapshot-Bindung:** `basedOn` muss auf einen vorhandenen Snapshot desselben Projekts mit gleichem Hash zeigen, sonst `409 snapshot_mismatch`.
- **Keine verlorenen Änderungen:** Der Aufrufer nennt die Version, die er bearbeitet hat (`parentVersion`). Gibt es inzwischen eine neuere, folgt `409 version_conflict`.
- Unveränderter Inhalt erzeugt keine neue Version. Jede neue Version wird im Audit-Log festgehalten (`project.script_version`).

## API (nur Admin, gleiche Herkunft)

| Methode | Pfad | Ergebnis |
| --- | --- | --- |
| GET | `/api/v1/projects/<id>/script` | `latest` (mit Dokument) und `versions[]` (Version, Herkunft, Dauer, Abschnittsstatus) |
| POST | `/api/v1/projects/<id>/script` | `{document, parentVersion, origin?, note?}` gibt 201 bei neuer Version, 200 bei unverändertem Inhalt |
| GET | `/api/v1/projects/<id>/script/versions/<n>` | Eine frühere Version |

Fehler:

- 400 `invalid_script`: Fehlerpfade, ohne die übermittelten Werte zu wiederholen.
- 409 `version_conflict` / `snapshot_mismatch`.
- 404 und 405 wie üblich.

## Nachweise

- Unit: `packages/core/tests/script-model-112.test.mjs`.
- DB: `packages/db/tests/script-versions-112.integration.test.ts`.
- End-to-End gegen den Produktions-Build: `scripts/check-script-112.mjs` (CI-Workflow 073).
