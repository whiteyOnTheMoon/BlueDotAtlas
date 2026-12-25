# 136 – Preflight vor Video Production

**Issue:** #160 · **Entscheidung:** DEC-167 · **Status:** zur Abnahme

## Zweck

Vor „Generate Video“ zeigt Studio-Schritt 7 eine Prüfliste. Ein rot markierter Pflichtpunkt verhindert den Start und nennt den Grund und den Schritt, in dem er behoben wird.

## Prüfpunkte (`render-preflight-136-v1`)

| Punkt | Rot (sperrt) | Gelb (Warnung) | Schritt |
| --- | --- | --- | --- |
| Claims | offene Faktencheck-Befunde der letzten Skriptfassung (118) oder kein Skript | Faktencheck-Warnungen | 5 |
| Aktualität | kein Snapshot; Skript beruht auf älterem Snapshot als dem neuesten | Live-Topic hat neue Meldungen seit dem Snapshot | 3 |
| Skriptfreigabe | letzte Fassung nicht freigegeben (mit Blockern aus 120) | – | 5 |
| Rechte | Medium des gespeicherten Szenenplans ohne geklärte Projektrechte (106) | – | 4 |
| Dateiverfügbarkeit | Datei fehlt (Cache `failed`/`expired`, Upload nicht in der Bibliothek) oder ist noch nicht im Cache | – | 4 |
| Narration | keine aktuelle Stimmfreigabe oder Timing geändert (129) | – | 6 |
| Bildformat | – (seit DEC-187 nur Warnung) | unter 1280×720 oder Größe unbekannt (wirkt weich), unter 1920×1080 (wird hochskaliert), nicht 16:9 (wird beschnitten) | 4 |
| Medienabdeckung | kein Szenenplan, Lücken, nicht gespeichert oder veraltet (135) | – | 7 |
| Renderbudget | Filmlänge unbekannt; Schätzung über 360 min; Monatstopf ausgeschöpft | Monatstopf zu 80 % genutzt | 7 |

Die Renderzeit wird nach dem VPS-Benchmark 061 geschätzt: 11,9 Renderminuten je Filmminute bei 0,5 CPU. Die Jobgrenze liegt bei 6 Stunden. Der Monatstopf ist der gemeinsame 25-€-Topf für bezahlte KI-Nutzung (016); das Rendern selbst kostet nichts.

## API und Oberfläche

- `GET /api/v1/projects/<id>/render-preflight` liefert die Punkte mit Status, Gründen und Schritt, dazu `ready`, `blocking`, `warnings` und die Schätzung.
- Schritt 7 zeigt das Panel „Render preflight“ unter dem Szenenplan. „Generate Video“ ist gesperrt, solange ein Pflichtpunkt rot ist. Der Hinweis darunter nennt die roten Punkte.
- Nach „Save scene plan“ lädt das Panel neu.
- Auch bei grünem Preflight bleibt der Knopf bis 137 gesperrt. Ab 137 prüft der Renderstart denselben Preflight auf dem Server.

## Prüfung

- Kern: `packages/core/tests/render-preflight-136.test.mjs`. Jeder rote Punkt, Warnungen sperren nicht, leerer Ausgangszustand.
- Datenbank: `packages/db/tests/render-preflight-136.integration.test.ts`. Rechte, Dateizustand und Größe der Medien.
- E2E: `scripts/check-render-preflight-136.mjs`.
  - Ausgangszustand: fünf rote Punkte.
  - Ungespeicherter Szenenplan: genau „Media coverage“ ist rot, mit Grund und Link.
  - Nach dem Speichern in der Oberfläche ist alles grün.
  - Nach dem Widerruf der Stimmfreigabe sind Narration, Abdeckung und Budget wieder rot.
  - Dazu Wächter, Layout bei 1280/390 px und axe.
