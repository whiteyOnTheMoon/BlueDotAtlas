# 078 – NASA Earth Observatory als Pilotquelle

Stand: 13.12.2026 · DEC-109 · Issue [#102](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/102)

Abnahme: Aktuelle Feed-Einträge erscheinen einschließlich Originallink und Publikationsdatum.

## Offizieller Feed und Änderungen

| Stand | Adresse |
| --- | --- |
| bis Dezember 2025 | `https://earthobservatory.nasa.gov/feeds/earth-observatory.rss` (alte Seite, im Dezember 2025 nach science.nasa.gov umgezogen) |
| **ab 13.12.2026 verwendet** | `https://science.nasa.gov/feed/earth-observatory/image-of-the-day` |

Die offizielle Liste steht unter `science.nasa.gov/earth/earth-observatory/subscribe/feeds/`. Sie nennt „Image of the Day“ und „Natural Events“.

Beobachtungen beim Test am 13.12.2026:

- **Redirect:** Die Adresse antwortet mit 301 auf den WordPress-Feed `science.nasa.gov/feed/?science_org=19791,22453`. Der Adapter folgt dem Redirect, aber nur auf `science.nasa.gov` und nur über https.
- **Gemischter Inhalt:** Der Feed enthält 10 Einträge, davon 3 aus dem Earth Observatory. Die übrigen sind andere NASA-Science-Artikel, z. B. Europa Clipper oder APOD. „Natural Events“ lieferte denselben Inhalt.
- **XML-Fehler:** Im `<rss>`-Tag fehlt ein Leerzeichen (`xmlns:apod="…"xmlns:media="…"`). Der Adapter repariert genau diese Stelle (077) und meldet sie.
- **Validatoren:** `ETag` und `Last-Modified` sind vorhanden. Größe etwa 450 KB.

## Feldzuordnung (nur benötigte Metadaten)

| Feld | Herkunft |
| --- | --- |
| `title` | `<title>` als reiner Text |
| `url` (Originallink) | `<link>`, Canonical URL. **Filter:** Nur Seiten unter `https://science.nasa.gov/earth/earth-observatory/<artikel>/` werden übernommen |
| `publishedAt` | `<pubDate>` in UTC |
| `author` | `<dc:creator>` |
| `summary` | `<description>` als reiner Text, ohne den WordPress-Zusatz „The post … appeared first on NASA Science“, höchstens 600 Zeichen |
| `credit` | fest „NASA Earth Observatory“ |
| `dedupeKey` | aus der guid (`science.nasa.gov/?p=…`) |

Nicht übernommen werden `content:encoded` (Volltext), Bilder, Medien, Kategorien und Kommentare.

## Nutzungsauflagen (in der Quelle gespeichert)

Laut NASA Images and Media Usage Guidelines (www.nasa.gov/nasa-brand-center/images-and-media/):

- NASA-Inhalte sind in den USA „generally not subject to copyright“.
- „NASA should be acknowledged as the source“.
- Es darf kein Eindruck einer Empfehlung durch NASA entstehen.
- Fremdmaterial Dritter ist gekennzeichnet und urheberrechtlich geschützt.

Für BlueDotAtlas folgt daraus:

- Namensnennung „NASA Earth Observatory“ und Link zur Originalseite.
- Bilder aus Artikeln brauchen vor jeder Verwendung im Video eine eigene Rechteprüfung. Die Rechte-Prüfung vor Veröffentlichung bleibt Pflicht.

## Umsetzung

- `packages/providers/src/sources/`:
  - `builtInSources` mit fester Adresse, erlaubten Hosts, Intervall (6 h) und Nutzungsauflagen
  - `mapNasaEoEntries` (Zuordnung und Filter)
  - `fetchBuiltInSource`: https, nur `science.nasa.gov`, auch bei Redirects
- **Register (Schritt 2):** Der Bereich „Built-in sources“ bietet „+ Add NASA Earth Observatory – Image of the Day“. Die Quelle wird inaktiv angelegt; die Aktivierung entscheidet der Betreiber. Die Karte trägt das Abzeichen „Built-in adapter“.
- **Test:** Bei eingebauten Quellen ruft „Test“ den echten Feed serverseitig ab (`POST /api/v1/sources/<id>/test`). Angezeigt werden die neuesten Einträge (bis 5) mit Originallink, Datum und Autor, dazu die Zahl ausgefilterter Einträge und ein Hinweis auf die Reparatur. Ein Erfolg setzt „Last successful fetch“.
  - Abgerufen wird nur, wenn die gespeicherte Adresse genau der geprüften entspricht.
  - Eigene Quellen erhalten bis 081 die Antwort 409 `live_test_unavailable`.
  - Fehler zeigen die Ursache in Klartext, etwa „the publisher did not answer in time“.

## Nachweis

- `packages/providers/tests/nasa-eo-078.test.mjs` nutzt eine gekürzte Kopie des echten Feeds vom 13.12.2026: Struktur und XML-Fehler bleiben, Texte sind gekürzt, Medien fehlen. Geprüft werden:
  - Zuordnung und Filter (2 von 3)
  - Definition gültig nach 075
  - Redirect nur auf den geprüften Host
  - Validatoren nur an der ersten Adresse
  - 304
- `scripts/check-nasa-eo-078.mjs` (Chrome) prüft:
  - Quelle aus dem Register hinzufügen
  - Live-Test gegen den echten Feed
  - jede angezeigte Zeile hat einen Originallink unter `/earth/earth-observatory/` und ein Datum
  - letzter Erfolg gespeichert
  - eigene Quelle → 409, unbekannter Adapter → 400, anonym → 401, fremde Herkunft → 403
- Ergebnis lokal am 13.12.2026 mit `BDA_078_LIVE=1`: drei aktuelle Einträge mit Originallink und Datum:
  - „Twin Cyclones, Opposite Spin“, 11.12.2026
  - „A Wet Turnaround for the Four Corners“, 10.12.2026
  - „Hunting for Hidden Fires in the Amazon“, 09.12.2026
- In der CI läuft derselbe Test. Ist NASA nicht erreichbar, gilt ein klar gemeldeter Abruffehler als bestanden, damit ein NASA-Ausfall keine fremden PRs blockiert.

## Grenzen

- Kein regelmäßiger Abruf und keine Speicherung der Einträge: Scheduler mit 083, Nachrichtenmodell mit 085. Der Test zeigt die Einträge an, speichert aber nur „letzter Erfolg“.
- Die Quelle wird nicht automatisch angelegt oder aktiviert, auch nicht auf dem VPS.
- Keine Kosten. Rechte-Prüfung vor jeder Veröffentlichung.
