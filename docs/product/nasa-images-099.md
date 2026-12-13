# 099 – NASA Image and Video Library

Stand: 13.12.2026 · DEC-130 · Issue [#123](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/123)

Abnahme: Vorschau und Originalherkunft sind sichtbar; ungeklärtes Drittmaterial bleibt nicht freigegeben.

## Schnittstelle (Adapter `nasa_images`, `@bluedotatlas/providers/media`)

- **Offizielle API ohne Schlüssel:** `https://images-api.nasa.gov` mit `/search` (Parameter `q`, `media_type`, `page`, `page_size`; Einzelabfrage mit `nasa_id`) und `/asset/{nasa_id}` (Dateiliste). Die technischen Metadaten (`metadata.json`) liegen auf `https://images-assets.nasa.gov`.
- **Nur diese zwei Hosts:** Auch Redirects und Dateilinks auf andere Hosts werden verworfen. NASA liefert teils `http://`-Links auf den eigenen Asset-Host; sie werden auf https umgestellt.
- **Übernommene Metadaten:**
  - Titel, Beschreibung, Datum, Schlagworte, Fotograf bzw. Urheber (sonst „NASA (Zentrum)“);
  - Vorschau (`~thumb.jpg`);
  - Originalherkunft `https://images.nasa.gov/details/<nasa_id>`.
- **Verfügbare Auflösungen:** `~orig`, `~large`, `~medium`, `~small`, `~preview`, `~mobile`, `~thumb` mit Dateityp. Für das Original zusätzlich Breite, Höhe, Größe und Dauer aus `metadata.json`. Untertitel und Metadaten-Dateien sind keine Renditions.
- **Fehler:** typisiert (098). Ein NASA-Ausfall erscheint in der Suche als Provider-Status, andere Provider laufen weiter.

## Nutzungsbedingungen (geprüft am 13.12.2026)

Quelle: [NASA Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/)

- NASA-Inhalte sind in den USA im Allgemeinen nicht urheberrechtlich geschützt. NASA soll als Quelle genannt werden. Die Nutzung muss sachlich sein und darf keine Unterstützung durch NASA nahelegen.
- NASA nutzt gelegentlich geschütztes Material Dritter. Es ist mit dem Rechteinhaber gekennzeichnet, und NASAs Nutzung überträgt anderen keine Rechte.
- Für Werbung oder Promotion brauchen NASA-Logos, Insignien und erkennbare NASA-Mitarbeitende eine Klärung.

## Drittmaterial

`thirdPartySigns` prüft jeden Eintrag konservativ auf diese Anzeichen:

- ©, „copyright“, „all rights reserved“;
- „courtesy of …“, außer „courtesy of NASA“;
- „used with permission“;
- Nachrichtenagenturen (Getty, Reuters, AP, AFP, …);
- eine andere Raumfahrtagentur in einer Credit-Zeile (z. B. „Credit: ESA/NASA“, „Photo: JAXA“). Die bloße Erwähnung einer Agentur zählt nicht.
- Fotograf oder Urheber ohne NASA-Bezug;
- Rechte-, Credit- oder Copyright-Felder in `metadata.json` mit fremdem Namen.

Dabei gilt:

- **Ohne Anzeichen** wird `government_work` vorgeschlagen („NASA Images and Media Usage Guidelines“, Credit „NASA“ bzw. „NASA/Fotograf“, Hinweise zu Endorsement und Logos).
- **Mit Anzeichen** wird `unknown` vorgeschlagen, mit Rechteinhaber, Anzeichen und dem Hinweis, dass der Rechteinhaber kontaktiert werden muss. Eine Freigabe verlangt laut 097 eine bekannte Rechtsgrundlage und den vollständigen Nachweis. Solches Material **bleibt deshalb gesperrt**, bis die Bedingungen des Rechteinhabers dokumentiert sind.
- In jedem Fall wird der Vorschlag als `unreviewed` gespeichert. Auch reines NASA-Material ist gesperrt, bis die Rechteprüfung (106) es für konkrete Einsatzkontexte freigibt.

## Oberfläche und API (nur Admin)

- **`/admin/media` – Media search** (Link im Dashboard):
  - Provider mit Status, Nutzungsbedingungen und Prüfdatum;
  - Suche mit Medienarten; Status je Provider; Treffer mit **Vorschau** (`referrerpolicy=no-referrer`), Art, Urheber, Datum und **Originallink**; Kennzeichnung „In library · rights …“.
  - **Details:** größere Vorschau, Originallink, Abmessungen und Dauer. Bei Verdacht steht eine **Drittmaterial-Warnung** da. Darunter folgen die Lizenzhinweise des Providers („ein Hinweis, keine Freigabe“) und die verfügbaren Dateien.
  - **„Add to library (unreviewed)“** importiert den Eintrag.
- **API:**
  - `GET /api/v1/media-providers`
  - `GET /api/v1/media-search?q=&kinds=&providers=&page=`: Treffer mit Bibliotheksstatus
  - `GET /api/v1/media-search/<provider>/<id>`: Details
  - `POST /api/v1/media-assets/import` mit `{provider, providerAssetId}`: Asset und Lizenzrevision 1 `unreviewed`; Duplikat 409.

## Prüfung

- `packages/providers/tests/nasa-images-099.test.mjs` mit Fixtures im offiziellen Antwortformat, ohne Netz. Geprüft werden:
  - Endpunkte und Parameter; ungültige IDs und Typen werden verworfen;
  - https-Umstellung; fremde Hosts werden verworfen;
  - Renditions und Metadaten;
  - NASA-Credit; Drittmaterial-Erkennung mit Positiv- und Negativfällen;
  - der Vorschlag ist immer `unreviewed`; Drittmaterial lässt sich nicht freigeben;
  - Fehler und Ausfall.
- `scripts/check-nasa-images-099.mjs` in Chrome gegen den Produktions-Build. **Im CI mit `BDA_099_LIVE=1` live gegen NASA:**
  - Treffer mit geladener Vorschau und Originallink;
  - Details mit Dateien und Lizenzhinweisen;
  - Import als `unreviewed`, gesperrt in allen 6 Kontexten; zweiter Import 409;
  - axe ohne ernste Verstöße; Schutzprüfungen.

  Ohne Live-Pflicht (z. B. in einer Sandbox ohne NASA-Zugang) muss der Ausfall als Provider-Status sichtbar sein.

## Grenzen

- Die Erkennung von Drittmaterial ist heuristisch und eher zu streng. Sie ersetzt nicht die Prüfung der Dateiseite durch die Redaktion.
- Logos und Personen im Bild werden nicht erkannt; die Hinweise weisen darauf hin.
- Download und SHA-256 kommen mit 105. Bis dahin kann ein importiertes Asset nicht freigegeben werden (097: Freigabe nur mit Dateiversion).
- Vorschaubilder lädt der Browser direkt von `images-assets.nasa.gov` (ohne Referrer). Ein Proxy oder Cache folgt mit 105.
- Keine Kosten, keine Migration.
