# 079 – NOAA-Feeds

Stand: 13.12.2026 · DEC-110 · Issue [#103](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/103)

Abnahme: Einträge sind nach Themenbereich filterbar und nicht mit anderen NOAA-Feeds vermischt.

## Auswahl aus den NOAA-Angeboten (geprüft am 13.12.2026)

Grundlage sind die offiziellen Feed-Listen `www.noaa.gov/rss-feeds` und `oceanservice.noaa.gov/rss.html`.

| Feed | Themenbereich | Ergebnis |
| --- | --- | --- |
| **NOAA Ocean Service – Ocean Facts** `oceanservice.noaa.gov/rss/oceanfacts.xml` | Ozean | **Verwendet.** 343 Erklärartikel, zuletzt 09.10.2026, ETag/Last-Modified vorhanden |
| **NOAA GFDL – News** `www.gfdl.noaa.gov/news/feed/` | Klima | **Verwendet.** Klimaforschung des Geophysical Fluid Dynamics Laboratory, wenige Beiträge pro Jahr |
| www.noaa.gov Themenfeeds (`/taxonomy/term/<id>/feed`: Climate 283, Ocean 259, Hurricanes 131 …) | Klima, Ozean, Wetter | **Nicht nutzbar:** CloudFront antwortet einem erkennbaren Feed-Reader mit 403. Wir tarnen den Client nicht. |
| NOS News `oceanservice.noaa.gov/rss/nosnews.xml` | Ozean | **Abgewiesen:** kein wohlgeformtes XML (ein `<item>` doppelt geöffnet), falsche Wochentage, neuester Eintrag Frühjahr 2026 |
| Explore, nosimages (oceanservice) | Ozean | Nicht mehr gepflegt (2015 bzw. 2020) |
| AOML (Hurrikanforschung) | Wetter | 403 von CloudFront |
| National Hurricane Center (`www.nhc.noaa.gov`) | Wetter | Host in dieser Arbeitsumgebung nicht freigegeben, daher noch nicht geprüft |

Wetter hat damit noch keinen NOAA-Feed. Infrage kommt das National Hurricane Center, sobald sein Host erreichbar ist.

## Umsetzung

- **Gemeinsames Modell** (`packages/providers/src/sources/topic-feed.ts`): Jede eingebaute Quelle hat eine eigene **Quellen-ID** (`adapter`) und einen **Themenbereich** (`earth`, `ocean`, `climate`, `weather`). Weitere Angaben je Quelle: feste Adresse, erlaubte Hosts, Seitenpräfixe, Credit und Nutzungsauflagen.
- **Einträge:** Jeder Eintrag trägt `sourceAdapter` und `topic`. Übernommen werden nur Seiten unter den Präfixen der eigenen Quelle. Damit liefert der XML-Inhalt eines anderen Feeds 0 Einträge.
- **Filter:** `filterByTopic(items, topic, adapters?)` grenzt nach Themenbereich und optional nach Quellen-IDs ein.
- **Abruf:** NOAA-Abrufe bleiben auf dem jeweils eigenen Host, auch bei Redirects.
- **NASA Earth Observatory (078)** nutzt jetzt dasselbe Modell, mit Thema `earth`.
- **Nutzungsauflagen:**
  - Werke von NOAA-Mitarbeitern sind US-Regierungswerke und in der Regel gemeinfrei.
  - Credit „NOAA“ mit Dienststelle und Link zur Originalseite.
  - Kein Eindruck einer Empfehlung durch NOAA.
  - Bilder Dritter brauchen eine eigene Rechteprüfung.
- Intervall jeweils 1 Tag.
- **Register:**
  - Die Karten zeigen den Themenbereich.
  - Ab zwei Themen erscheint ein Filter „Topic“; die Zusammenfassung zeigt dann z. B. „showing 1 (Climate)“.
  - Beide NOAA-Quellen sind als „Built-in sources“ hinzufügbar und live testbar.

## Nachweis

- `packages/providers/tests/noaa-079.test.mjs` nutzt gekürzte Kopien der echten Feeds vom 13.12.2026. Geprüft werden:
  - zwei Teilbereiche mit eigenen IDs und Themen
  - Zuordnung je Feed
  - Filter je Thema und Quelle
  - keine Überschneidung
  - fremdes XML ergibt 0 Einträge
  - Redirect auf einen anderen NOAA-Host wird abgewiesen
- `scripts/check-noaa-079.mjs` (Chrome, in `ui-review-073-check.yml`): Beide Quellen werden hinzugefügt und live getestet. Jede zeigt nur Links aus ihrem eigenen Feed. Der Filter „Ocean“ zeigt nur Ocean Facts, „Climate“ nur GFDL.
- Lokal mit `BDA_079_LIVE=1` am 13.12.2026: je 5 Einträge live.

## Grenzen

- Kein automatischer Abruf (083), keine Speicherung der Einträge (085).
- Wetter bleibt ohne NOAA-Feed, bis das NHC erreichbar ist. Keine Kosten.
