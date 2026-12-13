# 095 – TopicSnapshot pro Projekt

Stand: 13.12.2026 · DEC-126 · Issue [#119](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/119)

Abnahme: Ein bestehendes Skript bleibt reproduzierbar, auch wenn sich der Feed aktualisiert.

## Ablauf

1. **„Select Topic“** (094) friert im selben Vorgang **Snapshot v1** ein (`reason: selected`).
2. Der Snapshot enthält, was das Skript braucht: den Research Brief (093) ohne Erzeugungszeitpunkt, die Aussagen mit Status, Zahl, Review und aktiven Belegen, die Meldungen mit Originallink und den Datenstand (091).
3. **Spätere Nachrichten ändern den Snapshot nie.** Neue Meldungen, geänderte Zahlen, neue oder entfernte Aussagen und geänderte Fakten werden in Studio-Schritt 3 als **Änderungen seit dem Snapshot** aufgelistet.
4. **„Accept updates as snapshot vN+1“** friert den aktuellen Stand als nächste Version ein (`reason: accepted_updates`). Ohne Änderungen entsteht keine neue Version.
5. Ab *in review*, *approved* oder *archived* ist das gesperrt (409). Die Snapshots bleiben lesbar.

## Unveränderlichkeit

- Tabelle `topic_snapshots` (Migration `0014_topic_snapshots_095`): Projekt, fortlaufende Version (eindeutig je Projekt), Topic-Schlüssel, Grund, Inhalt (`topic-snapshot.v1`) und **SHA-256 über kanonisches JSON** (sortierte Schlüssel, Reihenfolge-unabhängig).
- Ein **Trigger** lehnt jedes `UPDATE` und `DELETE` ab („topic snapshots are append-only“). Das ist der erste Trigger im Projekt. Er sitzt in der Datenbank, damit auch ein Fehler im Code nichts überschreiben kann.
- Jede Version erzeugt das Audit-Ereignis `project.topic_snapshot` mit Version, Grund und Hash.
- Ein Skript (ab 096 bzw. M08) referenziert Projekt und Snapshot-Version; derselbe Hash belegt denselben Stand.

## Änderungserkennung (`@bluedotatlas/core/topic-snapshot`)

`diffSnapshot(eingefroren, aktuell)` liefert diese Änderungsarten:

| Art | Bedeutung |
| --- | --- |
| `report_added`, `report_removed` | Meldungen im Topic neu bzw. nicht mehr enthalten |
| `claim_added`, `claim_removed` | Aussagen neu bzw. entfernt |
| `claim_changed` | geändert: Wortlaut, Zahl (z. B. „figure 955 hPa → 948 hPa“), Status, Review, Belegzahl oder Messzeitraum |
| `facts_changed` | die Faktenliste des Briefs hat sich geändert |
| `data_stand_changed` | die Datenstand-Zeilen haben sich geändert |
| `topic_missing` | das Topic existiert nicht mehr; der Snapshot bleibt gültig |

## API

| Methode | Pfad | |
| --- | --- | --- |
| GET | `/api/v1/projects/<id>/topic/snapshots` | neueste Version mit Inhalt, alle Versionen, Änderungen seit dem Snapshot, `locked` |
| GET | `/api/v1/projects/<id>/topic/snapshots/<n>` | eine Version (unverändert) |
| POST | `/api/v1/projects/<id>/topic/snapshots` (`{}`) | Updates übernehmen: 201 neue Version, 200 nichts Neues; 409 `no_topic`, `topic_missing`, `topic_locked` |

Alle Endpunkte sind nur für Admins. POST ist nur same-origin erlaubt; DELETE gibt es nicht (405).

## Prüfung

- Core: `packages/core/tests/topic-snapshot-095.test.mjs` (kanonisches JSON, Reihenfolge, Änderungsarten).
- DB: `packages/db/tests/topic-snapshot-095.integration.test.ts`. Geprüft werden:
  - v1 bei Auswahl; stabiler Cluster-Schlüssel nach Neuaufbau;
  - Änderungen bei neuer Meldung und geänderter Zahl, v1 mit gleichem Hash und Inhalt;
  - Trigger gegen UPDATE und DELETE;
  - v2 bei Übernahme, keine Version ohne Änderung, Sperre in Review.
- Browser: `scripts/check-topic-snapshot-095.mjs` gegen den Produktions-Build (CI-Workflow `ui-review-073-check`). Ablauf:
  - Auswahl in Schritt 3 friert v1 ein.
  - Eine neue Meldung und eine Zahl 955 → 948 hPa erscheinen als 2 Änderungen; v1 bleibt identisch; axe ohne ernste Verstöße.
  - „Accept updates“ friert v2 ein, v1 bleibt lesbar.
  - In Review: 409. Schutzprüfungen: 401, 400, 403, 404, 405.

## Grenzen

- Der Snapshot friert Text und Daten ein, keine Medien. Medien und Rechte folgen in M08 bzw. Schritt 4.
- Auf dem VPS erst mit Migration 0014 (zusammen mit 0005–0013 freigabepflichtig). Keine Kosten.
