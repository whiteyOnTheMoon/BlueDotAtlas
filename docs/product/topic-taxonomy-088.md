# 088 – Topic-Kategorien und Ortsbezug normalisieren

Stand: 13.12.2026 · DEC-119 · Issue [#112](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/112)

Abnahme: Topics lassen sich korrekt filtern und Kartenbezüge später verwenden.

## Topic-Taxonomy (`@bluedotatlas/core/taxonomy`, `taxonomy-088-v1`)

### Kategorien

| ID | Kategorie | Beispiele für Treffer |
| --- | --- | --- |
| `climate_change` | Klimawandel | Erwärmung, Treibhausgase, CO₂, Meeresspiegelanstieg, IPCC; Ereignistyp Eisverlust, Hitzewelle |
| `extreme_weather` | Extremwetter | Starkregen, Sturmflut, Hitzewelle, Monsun; Ereignistyp Tropensturm, Flut, Tornado |
| `oceans` | Ozeane | Ozean, Meer, Korallen, Strömungen, El Niño; Ereignistyp Algenblüte, Tsunami |
| `satellites` | Satelliten | Satellit, Landsat, Sentinel, MODIS, GOES, „from orbit“, ISS |
| `natural_disasters` | Naturkatastrophen | Evakuierung, Schäden, Opfer; Ereignistyp Beben, Vulkan, Waldbrand |
| `ecosystems` | Ökosysteme | Arten, Wälder, Lebensräume, Vegetation; Ereignistyp Algenblüte, Dürre |
| `geology` | Geologie | Verwerfung, Platten, Magma, Seismik; Ereignistyp Beben, Vulkan, Erdrutsch |

Zuordnung:

- **Ereignistyp aus 086:** Er zählt 3 Punkte für die erste und 2 für weitere Kategorien.
- **Schlüsselwörter:** Jedes verschiedene Schlüsselwort zählt 1 Punkt, höchstens 3.
- **Schwelle:** Eine Kategorie gilt ab 2 Punkten. Die höchste ist die **Primärkategorie**.

Jede Kategorie trägt ihre Begründung, z. B. „event type: tropical cyclone“ oder „keywords: storm surge, heavy rain“. Ein Topic kann mehrere Kategorien haben, aber auch keine.

### Ortsbezug

- **Ortskatalog:** Er ist aus 086 übernommen. Jeder Ort hat einen Typ (Ozean, Meer, Kontinent, Region, Land, Bundesstaat), einen ISO-3166-Code (sofern vorhanden) und einen ungefähren Mittelpunkt (WGS 84).
- **`places`:** die genannten Orte, der spezifischste zuerst. Reine Oberregionen eines anderen genannten Orts fallen weg („Caribbean“ neben „Jamaica“).
- **`placeChain`:** alle Orte samt Oberregionen, für Filter. `place=caribbean` findet Jamaika, `place=united_states` findet Florida.
- **`point`:** der Kartenpunkt.
  - Er kommt aus ausdrücklichen Koordinaten im Text (`42.6°N 143.1°E`, `latitude …, longitude …`), Quelle `text`.
  - Sonst ist es der Mittelpunkt des spezifischsten Orts, Quelle `place`.
- **`bbox`:** grobe Ausdehnung aller genannten Orte.
- **`time`:** erster und letzter Veröffentlichungszeitpunkt des Topics.

## Speicherung (Migration `0009_topic_taxonomy_088`)

- **Neue Spalten in `topic_clusters`:**
  - `categories` und `place_chain`, jeweils mit GIN-Index;
  - `primary_category`, `category_reasons`;
  - `latitude`/`longitude` (per CHECK gültig, mit `point_source`);
  - `bbox`, `taxonomy_version`.
- **Neuaufbau:** Gesetzt werden die Spalten beim Cluster-Neuaufbau (086) aus Titel und Kurzfassung aller Mitglieder.

## API

`GET /api/v1/topic-clusters` hat zwei neue Filter:

- `category=<id>`: Primär- oder Nebenkategorie.
- `place=<ort-id>`: Der Ort und alles, was darin liegt.

Beide sind kombinierbar. Unbekannte Werte, leere und doppelte Parameter ergeben 400. Jedes Cluster trägt `taxonomy` mit Kategorien, Primärkategorie, Orten, Ortskette, Punkt und Ausdehnung.

## Prüfung

- `packages/core/tests/taxonomy-088.test.mjs`:
  - die sieben Kategorien;
  - Klassifizierung von Sturm, Beben, Blüte, Klimabericht und Nicht-Thema;
  - Ortskette, Punkt und Ausdehnung;
  - Koordinaten im Text;
  - jeder Katalogort mit gültigem Kartenbezug.
- `packages/db/tests/taxonomy-088.integration.test.ts`: 13 Filterkombinationen und gespeicherte Kartenpunkte.
- `scripts/check-taxonomy-088.mjs` (CI, Produktions-Build): dieselben Filter über die API und die 400-Fälle.

## Grenzen

- Der Ortskatalog ist klein (63 Orte) und nur englisch. Unbekannte Orte ergeben keinen Kartenpunkt.
- Mittelpunkte sind grob, für Übersichtskarten gedacht. Genaue Geometrien kommen mit den Karten-Szenen (056/M08).
- Die Kategorien beruhen auf Schlüsselwörtern; die Begründungen zeigen, warum.
- Auf dem VPS erst mit den Migrationen 0005–0009 (freigabepflichtig).
