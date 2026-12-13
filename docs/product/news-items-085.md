# 085 – Normalisiertes Nachrichtenmodell (NewsItem)

Stand: 13.12.2026 · DEC-116 · Issue [#109](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/109)

Abnahme: Jeder Eintrag hat Quelle, Originallink und Abrufprotokoll.

## Modell

Ein NewsItem ist eine Zeile in `source_entries` (aus 083). Es gibt eine Zeile je Quelle und Dublettenschlüssel. Migration `0007_news_items_085` ergänzt:

| Feld (API) | Spalte | Herkunft |
| --- | --- | --- |
| `title`, `summary`, `author`, `publishedAt` | wie 083 | Feed |
| `originalUrl` | `url` | Link des Herausgebers (nur http/https) |
| `updatedAt` | `updated_at` | RSS hat keins, Atom `<updated>` |
| `language` | `language` | RSS `<language>`/`dc:language`, Atom `xml:lang` (Eintrag vor Feed); nur gültige BCP-47-Tags, sonst leer |
| `credit` | `credit` | Herausgeber eingebauter Quellen (NASA, NOAA, USGS); bei eigenen RSS-Quellen leer |
| `contentAccess` | `content_access` | immer `metadata_only`, per CHECK erzwungen. Artikelseiten werden nie kopiert |
| `provenance.publisherId` | `guid` | RSS `<guid>`, Atom `<id>` |
| `provenance.sourceId/sourceName/sourceKind/feedUrl` | Join `news_sources` | Quelle |
| `provenance.firstRunId/firstSeenAt/firstFetchedBy` | `first_run_id`, `first_seen_at`, Worker des Laufs | erster Import |
| `provenance.lastRunId/lastSeenAt` | `last_run_id`, `last_seen_at` | letzter Abruf, der den Eintrag sah |
| `provenance.dedupeKey` | `dedupe_key` | Dublettensperre (083) |

Ein erneuter Abruf legt keinen neuen Eintrag an:

- Er verschiebt nur `last_run_id` und `last_seen_at`.
- Er übernimmt ein neueres `updatedAt`.
- Titel, Text und erster Lauf bleiben wie beim ersten Import.

Die Zählung „neu“ im Abrufprotokoll kommt aus `INSERT … ON CONFLICT … RETURNING (xmax = 0)`.

## API (nur Admin)

- `GET /api/v1/news-items?sourceId=<uuid>&limit=1–200&offset=0–10000`:
  - Liefert die neuesten zuerst (Veröffentlichung, sonst erster Abruf).
  - Unbekannte oder doppelte Parameter ergeben 400.
- `GET /api/v1/news-items/<id>` liefert einen Eintrag (400 bei ungültiger ID, 404 wenn unbekannt).
- Andere Methoden ergeben 405.
- Einträge gelöschter Quellen erscheinen weder in der Liste noch im Detail.
- Schlüsselreferenzen kommen nicht vor.

## Prüfung

- `packages/providers/tests/news-items-085.test.mjs`: Sprach-Normalisierung, RSS-/Atom-Sprache, GUID.
- Die Built-in-Tests 078–080 prüfen GUID, Sprache und Update-Zeit der echten Feedstrukturen.
- `packages/db/tests/news-items-085.integration.test.ts` prüft:
  - die Herkunftsfelder;
  - dass ein zweiter Lauf den ersten Lauf behält;
  - dass ungültige Sprache leer bleibt;
  - dass `content_access` nicht änderbar ist;
  - dass Einträge gelöschter Quellen verborgen sind.
- `scripts/check-news-items-085.mjs` (CI, Produktions-Build) prüft:
  - die API mit Admin-Sitzung;
  - anonym 401;
  - Validierung, Paging, 404 und 405;
  - den zweiten Abruflauf und die gelöschte Quelle.

## Grenzen

- Noch keine Oberfläche: Die Einträge erscheinen in Discover Topics (094).
- Ereignis-Bündelung folgt in 086, Erkennung übernommener Pressemitteilungen in 087.
- Auf dem VPS erst nach Migration 0007 (und 0005/0006) und mit laufendem Worker. Beides ist freigabepflichtig.
- Keine Kosten.
