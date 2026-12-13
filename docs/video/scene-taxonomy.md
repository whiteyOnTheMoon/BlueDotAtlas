# Szenentypen und Fallback-Hierarchie (051)

**Roadmap:** 051 · **Issue:** #75 · **Entscheidung:** DEC-092 · **Code:** `packages/video/scene-director/scene-taxonomy.mjs`

Jede Szene hat eine **Hauptvisualisierung** und eine **geprüfte Ersatzvisualisierung**. Die Ersatzvisualisierung greift, wenn ein Clip fehlt, gesperrt ist oder im Review durchfällt. Geprüft heißt:
- Clips haben die Sperren des Asset-Rankers 054 bestanden: Rechte, Sichtung, Qualität, Auflösung, Länge, Motiv.
- Eigene Grafiken haben Datenverweise mit Quellen.
- Die Texttafel braucht nichts Externes.

## Die fünf Visualisierungstypen

| Typ | Was es ist | Shot-Arten (049) | Gut für | Nicht für |
| --- | --- | --- | --- | --- |
| `cinematic_footage` | Echte Kamera- oder Satellitenbilder: ISS, Flugzeug, Wellen, GOES-Bilder | `footage_fullscreen`, `footage_with_overlay`, `breathing_video` | Ankommen, Atempausen, „so sieht es aus“ | Messwerte, Zeitreihen |
| `scientific_animation` | Datengestützte 3D- oder Volumenvisualisierung eines Ereignisses (NASA SVS, GPM, TROPICS) | `footage_fullscreen`, `footage_with_overlay` | Aufbau eines Sturms, Regen, Wind, Auge | Ortsangaben ohne Karte |
| `animated_data` | Zeitreihe oder Anomalie als Animation (SST 23 Jahre, El Niño, globale Temperatur) | `footage_with_overlay`, `map` | Trends, „wärmer als“ | einzelne Stürme |
| `earth_map` | Karte, auf der der Ort zählt (Zugbahnen, Anomaliekarte, Meeresspiegel) | `map` | Wo passiert es, wie groß ist es | Bewegung im Sturm |
| `documentary_graphics` | Eigene Infografik aus Datenverweisen (`diagram_build`) | `infographic` | Zahlen mit Beleg, Vergleiche, Mechanismen | Stimmung |

**Letzte Stufe:** `text_card` (≤ 5 s, ein Satz, Story-Regeln Abschnitt 2). Sie ist immer möglich, gilt aber als Notlösung und fällt im Linter 059 unter die Texttafel-Grenzen.

**Brand-Intro/-Outro** liegen außerhalb der Hierarchie. Sie sind feste, eigene Clips; ihr Ersatz ist das statische Logo (`apps/web/public/brand/logo-dark.svg`) als Standbild.

Im Medienkatalog trägt jeder Clip seinen Typ (`visualType` in `docs/film/hurricanes-media-catalog-052.json`).

## Fallback-Hierarchie

Ein Ersatz muss **dieselbe Aussage** tragen, nicht nur den Platz füllen. Deshalb wird zuerst ein anderer geprüfter Clip desselben Typs gesucht, dann gilt die Kette:

| Haupttyp | Ersatz in dieser Reihenfolge |
| --- | --- |
| `cinematic_footage` | gleicher Typ → `scientific_animation` (dasselbe Ereignis) → `earth_map` (wo es passiert) → `documentary_graphics` → `text_card` |
| `scientific_animation` | gleicher Typ → `cinematic_footage` → `animated_data` → `documentary_graphics` → `text_card` |
| `animated_data` | gleicher Typ → `earth_map` → `documentary_graphics` (aus denselben Zahlen) → `text_card` |
| `earth_map` | gleicher Typ → `animated_data` → `documentary_graphics` → `text_card` |
| `documentary_graphics` | `text_card` |

Nicht akzeptable Ersätze:
- ein Clip eines **anderen Sturms ohne Beschriftung**: Regel 063, fremde Stürme sind immer beschriftet;
- Stimmungsbilder für eine Zahl;
- ungeprüfte oder gesperrte Clips, auch wenn sie „passen würden“;
- dieselbe Szene noch einmal, also derselbe Clip-Abschnitt.

Die Haupttyp-Vorgabe kommt aus dem Storyboard (`mainType`). Ohne Vorgabe ist es der Typ des besten geprüften Clips. Hat der Storyboard-Typ keinen geprüften Clip, bleibt die Szene **offen** (`ok: false`): Der Ersatz ist dann beschrieben, aber der Betreiber muss entscheiden.

## Prüfung am Hurrikanfilm

```bash
node scripts/describe-scenes-051.mjs docs/film/hurricanes-9min-v2g.narration-timing.json docs/film/hurricanes-9min-v2g.scene.json
```

| Szene | Hauptvisualisierung | Ersatz |
| --- | --- | --- |
| Kapitel 1 (Polo über Nacht) | `scientific_animation` Polo GPM | `documentary_graphics` aus `polo-plus-90kt` (einziger Polo-Clip) |
| Kapitel 2 (Wolken, Regen) | `scientific_animation` Ian | `scientific_animation` John |
| Kapitel 3 (warmes Wasser) | `animated_data` SST 23 Jahre | `animated_data` El Niño 2026 |
| Kapitel 4 (El Niño) | `animated_data` El Niño 2026 | `earth_map` El-Niño-Anomaliekarte |
| Kapitel 5 (Messen) | `scientific_animation` TROPICS Helene | `scientific_animation` TROPICS Erin |
| Kapitel 6 (Zukunft) | `animated_data` SST 23 Jahre | `animated_data` El Niño 2026 |
| Kapitel 7 (Fazit) | `scientific_animation` Ian | `scientific_animation` Polo GPM |

7/7 Szenen sind geprüft. Nicht verwendet werden:
- `P60-VID-001`: 720p, offene Freigabe;
- `P60-VID-002`: Rechte ungeprüft;
- `P60-VID-ALT-004`: Lizenz gesperrt;
- `K17`: eingebrannte Werte.

Echte Kamerabilder (`cinematic_footage`) sind im Katalog knapp. Das ist der größte Hebel für künftige Medienrecherche.

Tests: `packages/video/scene-director/scene-taxonomy.test.mjs` (CI `scene-render-v1-check.yml`).
