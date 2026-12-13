# 086 – Meldungen nach Ereignis zusammenführen (Topic-Clustering)

Stand: 13.12.2026 · DEC-117 · Issue [#110](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/110)

Abnahme: Zwei Artikel über dasselbe Ereignis werden gruppiert, aber unterschiedliche Ereignisse nicht verschmolzen.

## Verfahren (`@bluedotatlas/core/clustering`, Version `cluster-086-v2`)

Das Verfahren ist deterministisch und nachvollziehbar. Gleiche Eingabe ergibt gleiche Cluster und Schlüssel, unabhängig von der Reihenfolge. Es läuft ohne Kosten und ohne externen Dienst.

### Signale (Titel und Kurzfassung)

| Signal | Gewicht | Erkennung |
| --- | --- | --- |
| Text-Ähnlichkeit | 0,45 × Kosinus | TF-IDF über Titel (doppelt) und Kurzfassung, Stoppwörter und einfache Stammformen |
| Benanntes Ereignis | 0,25 | Sturmname („Hurricane/Typhoon/Tropical Storm X“) oder Magnitude (M 7.1, „7.1-magnitude“) |
| Ereignistyp | 0,20 | 15 Typen, z. B. Tropensturm, Erdbeben, Waldbrand, Flut, Hitzewelle, Vulkan, Eis |
| Ort | 0,15 | kleiner Ortskatalog (Länder, Bundesstaaten, Meere) mit Oberregionen; 088 erweitert ihn |
| Institution | 0,05 | NASA, NOAA, NHC, USGS, ESA, Copernicus, EUMETSAT, JMA, WMO, IPCC |
| Zeitnähe | 0,10 × (1 − Abstand/Fenster) | Veröffentlichungszeit |

Ein Artikel tritt einem Cluster bei, wenn er zwei Bedingungen erfüllt:

- Er verletzt **keine harte Regel gegenüber irgendeinem Mitglied**.
- Sein **mittlerer** Wert gegenüber allen Mitgliedern ist ≥ 0,5.

Damit kann ein einzelner Brückenartikel zwei Ereignisse nicht verketten. Sonst gründet der Artikel ein neues Cluster.

### Harte Regeln (nie zusammengeführt)

1. Veröffentlichungen mehr als 7 Tage auseinander (Zeitfenster).
2. Verschiedene Ereignistypen.
3. Verschiedene Sturmnamen.
4. Magnituden mehr als 0,3 auseinander.
5. Orte ohne Überschneidung, Oberregionen eingeschlossen. Florida und die USA passen zusammen, Kalifornien und Australien nicht. **Ab v2 (096):** Teilen beide Meldungen denselben Sturmnamen, gilt diese Regel nicht, denn ein Sturm zieht weiter (Kuba → Florida → Bahamas bleibt ein Cluster).

Keine Sturmnamen sind zum Beispiel „Center“ in „National Hurricane Center“, „Season“ oder „Hunters“.

### Begründungen

- **Jedes Mitglied** nennt, mit welchem früheren Mitglied es am stärksten verknüpft ist und warum. Beispiel: „same named storm: Melissa · same event type: tropical cyclone · shared place: Jamaica · published 18 h apart · text similarity 0.31 · shared terms: …“
- **Jedes Cluster** nennt bis zu 10 Fast-Treffer (`keptApartFrom`), also ähnliche Cluster, die eine harte Regel getrennt hat. Beispiel: „different named storms: Xaver vs Ysolde“.

## Speicherung (Migration `0008_topic_clusters_086`)

- `topic_clusters`: Schlüssel (`c-<erstes Mitglied>`, stabil über Neuaufbauten), Label, Ereignistyp, benanntes Ereignis, Orte, Institutionen, Schlüsselbegriffe, Fast-Treffer, Zeitraum, Anzahl und Algorithmus-Version.
- `topic_cluster_members`: Eintrag (eindeutig, also ein Eintrag in genau einem Cluster), Wert, Verknüpfung und Begründungen.

Cluster sind **abgeleitete Daten**. `rebuildTopicClusters` gruppiert die Einträge der letzten 30 Tage neu und ersetzt die Tabelle in einer Transaktion. Eine Advisory-Sperre serialisiert parallele Neuaufbauten, Leser sehen nie einen halben Stand.

- Der Ingestion-Worker (083) baut nach jedem Lauf mit neuen Einträgen neu.
- Ein Fehler dabei stoppt die Ingestion nicht.
- Eingefrorene Stände folgen mit dem Topic-Snapshot (095).

## API (nur Admin)

- `GET /api/v1/topic-clusters?minItems=1–100&limit=1–200&offset`:
  - Liefert die neuesten Ereignisse zuerst.
  - Jedes Cluster enthält seine Mitglieder (Titel, Originallink, Quelle, Datum, Wert, Begründungen), die Anzahl der Einträge und die Anzahl verschiedener Quellen.
- `GET /api/v1/topic-clusters/<id>`: 400, 404 oder 405 wie bei den anderen Routen.
- Einträge gelöschter Quellen verschwinden sofort aus ihren Clustern.

## Prüfung

- `packages/core/tests/clustering-086.test.mjs` (synthetische Meldungen) prüft:
  - Drei Melissa-Meldungen aus verschiedenen Blickwinkeln ergeben ein Cluster.
  - Hurrikan Erin in derselben Woche bleibt getrennt.
  - Zwei Meldungen zum M7.1-Beben in Japan ergeben ein Cluster; das M6.4-Beben in Chile am selben Tag bleibt getrennt.
  - Kalifornien-Brände werden zusammengeführt, ein Brand in Australien nicht.
  - Algenblüte und eine Melissa-Meldung nach 4 Wochen bleiben einzeln.
  - Das Ergebnis ist unabhängig von der Reihenfolge.
- `packages/db/tests/topic-clusters-086.integration.test.ts` prüft:
  - Clustering über drei Quellen;
  - parallele Neuaufbauten;
  - stabile Schlüssel;
  - die gelöschte Quelle.
- `scripts/check-topic-clusters-086.mjs` (CI, Produktions-Build) prüft:
  - die API mit Admin-Sitzung;
  - das Gruppieren;
  - die Fast-Treffer-Begründung;
  - die Validierung;
  - die gelöschte Quelle.

## Grenzen

- Nur Titel und Kurzfassung, keine Volltexte.
- Englischsprachige Muster. Andere Sprachen gruppieren nur über Textähnlichkeit, Zeit und Ort.
- Kein Embedding-Modell. Eine semantische Erweiterung (z. B. Gemini-Embeddings) wäre kostenpflichtig und bräuchte eine eigene Freigabe.
- Zwei verschiedene Ereignisse gleichen Typs am selben Ort innerhalb einer Woche und ohne Namen (z. B. zwei Hochwasser in Österreich) können zusammenfallen. Die Begründungen machen das sichtbar; 088 und 092 verfeinern das.
- Auf dem VPS erst mit den Migrationen 0005–0008 und dem Worker (freigabepflichtig).
