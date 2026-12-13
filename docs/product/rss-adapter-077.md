# 077 – RSS-Adapter und Parser

Stand: 13.12.2026 · DEC-108 · Issue [#101](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/101)

Abnahme: Testfeeds liefern normalisierte Einträge, ein Mehrfachabruf legt keine Dubletten an.

## Wo

`packages/providers/src/rss/` als Unterpfad `@bluedotatlas/providers/rss`. Der Adapter läuft nur auf dem Server bzw. im Worker (`node:crypto`, Netzwerk), nie im Browser. XML-Parser: `fast-xml-parser` 5.12.1.

## Formate und Normalisierung

Unterstützt werden RSS 2.0, RSS 1.0 (RDF) und Atom 1.0. Jeder Eintrag wird zu:

| Feld | Regel |
| --- | --- |
| `url` | **Canonical URL**, aufgelöst gegen Feed-Adresse bzw. `xml:base`. Nur http(s), Host klein, ohne Standardport, Zugangsdaten und `#…`. Tracking-Parameter (`utm_*`, `fbclid`, `gclid` …) entfernt. Bei RSS ohne `<link>` dient eine Permalink-`guid` als Adresse; bei Atom der `alternate`-Link |
| `guid` | `guid` (RSS 2.0), `rdf:about` (RSS 1.0) oder `id` (Atom) |
| `dedupeKey` | SHA-256 über die guid, ohne guid über die Canonical URL |
| `title`, `summary`, `author` | Reiner Text: HTML und Skripte entfernt, Entities aufgelöst. Längen: Titel 500, Zusammenfassung 2000, Autor 200 Zeichen |
| `publishedAt`, `updatedAt` | UTC ISO 8601. RFC 822 mit Offset oder benanntem Zeitzonenkürzel (EST, PDT, CEST …), ISO 8601 bzw. RFC 3339. Unbekanntes Kürzel → `null` statt Raten. Ohne Zeitzone gilt UTC, markiert mit `dateAssumedUtc` |

Einträge ohne Link oder Titel landen in `skipped`, mit Grund und Position. Doppelte Einträge im selben Dokument werden einmal übernommen. Mehr als 500 Einträge werden abgewiesen.

## Zeichensätze

Die Reihenfolge ist: Byte-Order-Mark, `charset` im Content-Type, `encoding` der XML-Deklaration, UTF-8. Getestet sind UTF-8 mit BOM, ISO-8859-1 per Deklaration und windows-1252 per Header. Ein unbekannter Zeichensatz fällt auf die nächste Stufe zurück.

## Abruf (`fetchFeed`)

- **Redirects** folgen manuell, höchstens 5. Schleifen werden erkannt. Ein Wechsel von https auf http wird abgewiesen, ebenso Ziele ohne http(s) oder mit Zugangsdaten. Die Endadresse wird zurückgegeben.
- **Bedingte Abfragen:** `If-None-Match` (ETag) und `If-Modified-Since` (Last-Modified) gehen nur an die erste Adresse. 304 ergibt `not_modified` ohne Einträge. Die neuen Validatoren werden zurückgegeben.
- **Grenzen:** 15 s Gesamtzeit, 5 MB (Content-Length vorab, beim Lesen zusätzlich gestreamt). Nur XML-/RSS-/Atom-Typen und `text/plain`; HTML wird abgewiesen. Keine Cookies, keine Zugangsdaten.
- **Fehler** haben feste Codes:
  - `http_error`
  - `rate_limited` (429/503, mit `Retry-After` in Sekunden)
  - `too_large`
  - `timeout`
  - `network_error`
  - `redirect_loop`
  - `redirect_refused`
  - `unsupported_content`
  - `url_refused`
  - `parse_error`
  - `not_a_feed`
  - `entity_declaration`
  - `too_many_entries`
- Fehlermeldungen enthalten nur Code und HTTP-Status, nie Adresse oder Inhalt.
- **Reparatur:** Nicht wohlgeformtes XML wird abgewiesen, mit genau einer Ausnahme: Fehlt zwischen zwei Attributen das Leerzeichen, wird es eingesetzt. Das betrifft nur das Innere von Tags; danach wird erneut validiert. Der Fehler kommt real im offiziellen science.nasa.gov-Feed vor (`xmlns:apod="…"xmlns:media="…"`, Stand 13.12.2026). Jede Reparatur steht in `repairs` und ist damit fürs Monitoring (084) sichtbar.
- **XML-Sicherheit:** Dokumente mit `<!ENTITY`-Deklaration werden abgewiesen (Schutz vor Entity-Expansion). Externe Entities werden nie aufgelöst.
- **Hook für 081:** `assertUrl(url)` wird für die Startadresse und jedes Redirect-Ziel aufgerufen. Hier setzt der SSRF-Schutz (private Netze, interne IPs) an.

## Keine Dubletten

`newEntries(entries, seenKeys)` liefert nur Einträge mit unbekanntem `dedupeKey`. Getestet mit einem lokalen Testserver:

1. Erster Abruf über einen 301-Redirect: 4 Einträge.
2. Zweiter Abruf mit ETag: Antwort 304, keine Einträge.
3. Dritter Abruf von einem Server, der Validatoren ignoriert: dieselben Einträge, 0 neue.

Die dauerhafte Sperre (eindeutiger Index auf Quelle + `dedupeKey`) kommt mit dem Nachrichtenmodell (085). Der parallele Abruf durch zwei Worker kommt mit dem Scheduler (083).

## Tests

`packages/providers/tests/rss-077.test.mjs` (11 Tests, in `pnpm test` und damit in der Pflicht-CI). Sie decken ab:

- Testfeeds RSS 2.0, Atom und RDF
- kaputtes XML, HTML und Entity-Expansion
- Zeichensätze und Datumsformate
- Canonical URLs
- Redirect, ETag und Dubletten
- alle Fehlercodes über einen lokalen HTTP-Server
- kein Herabstufen von https auf http

Es gibt keine externen Anfragen.

## Grenzen

- Noch nicht an das Quellenregister angebunden. Der Knopf „Test“ ruft weiterhin keinen Feed ab. Ein Abruf frei eingegebener Adressen folgt erst mit dem SSRF-Schutz (081). Die Pilotquellen kommen mit 078–080.
- Kein Retry und kein Back-off im Adapter (083).
- Zusammenfassungen sind bewusst kurz. Volltext und Abrufrechte klärt das Nachrichtenmodell (085).
