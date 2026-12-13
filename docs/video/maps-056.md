# Earth-/Karten-Prototyp (Roadmap 056)

Stand: 13.12.2026 · Entscheidung: DEC-097 · Code: [`packages/video/maps`](../../packages/video/maps/maps.mjs)

## Was es gibt

Das Modul erzeugt Karten als deterministische 1920×1080-SVG-Frames. Sie lassen sich als Standbild oder als 1080p30-Clip rendern.

- **Geodaten:** offline, ohne Kachelserver und ohne API-Key.
- **Projektion:** Web Mercator. Die Kamera ist `{lon, lat, zoom}`, Zoom als Web-Karten-Zoomstufe.
- **Kamerafahrt:** Keyframes mit weicher Ein-/Ausfahrt. Der Mittelpunkt bewegt sich geradlinig in Mercator. Der Zoom ändert sich gleichmäßig in Zoomstufen, also logarithmisch im Maßstab.
- **Overlays:** Marker und Beschriftungen sind an lon/lat gebunden und werden in jedem Frame neu projiziert. Ortsmarker kommen nur aus dem Datensatz (`{ place: 'La Paz' }`).
- **Georeferenz sichtbar:** Gradnetz mit Grad-Beschriftung, Maßstabsbalken (runde km-Länge, auf 1 % genau), Nordpfeil, Quellenzeile und Kartenlizenz in jedem Frame.

## Kontrollen (`validateMapSpec`)

Eine Karte wird nur gerendert, wenn alle diese Prüfungen bestehen:

| Prüfung | Regel |
| --- | --- |
| Zoomtempo | höchstens 1 Zoomstufe (×2) pro Sekunde an der schnellsten Stelle; Zoomstufe 3–10 |
| Datenabdeckung | Das sichtbare Gebiet liegt in jedem Frame ganz im Datensatz, es gibt keine leeren Ränder und keine erfundene Küste. |
| Ortsplausibilität | Marker liegen an Land (Toleranz 5 km wegen der generalisierten 1:50m-Küste). Labels mit `on: 'sea'` bzw. `on: 'land'` werden gegen die Länderflächen geprüft. |
| Safe-Area | Marker und Labels bleiben, solange sie sichtbar sind, außerhalb von Titelleiste, Quellenband und 96-px-Seitenrand. |
| Pflichtangaben | Titel, Quelle; im Datensatz Lizenz und Namensnennung |

## Geodaten und Lizenz

- **Quelle:** [Natural Earth](https://www.naturalearthdata.com/), Repository `nvkelso/natural-earth-vector`, fester Commit `ca96624a56bd078437bca8184e78163e5039ad19`.
  - 1:50m-Länder: Flächen und Grenzen.
  - 1:10m-Orte: Koordinaten.
- **Lizenz:** gemeinfrei (Natural Earth Terms of Use). Eine Namensnennung ist nicht nötig. Wir zeigen sie trotzdem: „Map data: Made with Natural Earth (public domain)“.
- **Datei:** `docs/data/natural-earth-eastern-pacific-056.json`, erzeugt mit `scripts/import-geodata-056.mjs`.
  - Ausschnitt 135°W–75°W, 5°N–40°N; Koordinaten auf 0,01° (≈ 1 km) gerundet.
  - Neun Orte, eindeutig über Name und Bundesstaat.
  - SHA-256 der Rohdateien stehen in der Datei.
- **Neuer Import:** Die beiden GeoJSON-Dateien aus `raw.githubusercontent.com/nvkelso/natural-earth-vector/<commit>/geojson/` laden, dann:

```bash
node scripts/import-geodata-056.mjs <ne_50m_admin_0_countries.geojson> <ne_10m_populated_places_simple.geojson> <commit>
```

## Beispiel: „Polo reached the coast of Baja California“

`specs-056.mjs` setzt den Satz aus Skript V2 als 8-s-Shot um:

- **Ablauf:** 1,6 s Überblick über den Ostpazifik (Zoom 5,5), dann eine Fahrt bis zur Halbinsel (Zoom 6,2, höchstens 0,6 Stufen/s).
- **Marker:** Tijuana, La Paz und Cabo San Lucas.
- **Labels:** PACIFIC OCEAN, MEXICO, BAJA CALIFORNIA.
- **Quelle:** NASA SVS 5681.
- **Absichtlich fehlt** ein Landfall-Punkt: Die Quellen nennen weder genaue Koordinaten noch ein eindeutiges Datum (Skript V2, Beleg Zeile 1).

## Rendern

```bash
node scripts/render-map-056.mjs <ausgabeordner> --stills
```

```bash
node scripts/render-map-056.mjs <ausgabeordner> --clip --seconds 8
```

Die Ausgabe gehört in einen privaten oder Scratch-Ordner und wird nicht committet. Der Clip ist H.264, yuv420p und 30/1.

## Prüfung

`node --test packages/video/maps/maps.test.mjs` führt 9 Tests aus:

- Lizenz und Herkunft des Datensatzes.
- Plausible Georeferenz:
  - La Paz in Mexiko, Los Angeles in den USA, der offene Pazifik als Meer.
  - Tijuana–Cabo San Lucas ≈ 1.250 km.
- Projektion hin und zurück.
- Maßstabsbalken gegen die Kugeldistanz.
- Kontrollierter, monotoner Zoom.
- Ansicht immer im Datensatz.
- Marker an ihre Koordinaten gebunden und in der Safe-Area.
- Gradnetz-Beschriftung auf den projizierten Linien.
- Pflichtangaben in jedem Frame.
- Ablehnung unplausibler Spezifikationen.
- Determinismus.

CI rendert den Clip und prüft 1920×1080, 30/1 und 240 Frames.
