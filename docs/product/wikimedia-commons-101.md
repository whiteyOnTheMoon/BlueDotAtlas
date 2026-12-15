# 101 – Wikimedia Commons

Stand: 14.12.2026 · DEC-152 · Issue [#125](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/125)

Abnahme laut Roadmap: CC-BY-Assets erzeugen korrekte Credit-Angaben; unklare Lizenzen blockieren die Verwendung.

## Schnittstelle (Adapter `wikimedia_commons`, `@bluedotatlas/providers/media`)

- **Offizielle MediaWiki Action API, ohne Schlüssel:** `https://commons.wikimedia.org/w/api.php`.
  - Suche: `generator=search` im Datei-Namensraum (`gsrnamespace=6`) mit `prop=imageinfo` (`url|size|mime|mediatype|extmetadata`, Vorschau 500 px, eine Standard-Thumbnailgröße von Wikimedia). Seitenweise über `gsroffset`; „weitere Treffer“ kommt aus `continue`.
  - Details: dieselbe Abfrage mit `pageids`.
  - `formatversion=2` und `maxlag=5`: Bei Datenbankverzug von Commons antwortet der Adapter mit `rate_limited` und belastet Commons nicht weiter.
  - Andere API-Fehler im Antworttext (HTTP 200) werden zu `http_error` und behalten den Commons-Code als `apiCode` (nur Buchstaben, Ziffern und `_.:-`, sonst `unknown`). Bei einem überlasteten Suchserver (`search-too-busy`, `search-backend-error`, `internal_api_error_DBQueryError`) fragt der Adapter nach 1,5 s genau einmal erneut.
- **Nur drei Hosts:**
  - `commons.wikimedia.org` für API und Dateiseiten;
  - `upload.wikimedia.org` für Dateien;
  - `thumb.wikimedia.org` für Vorschauen (so liefert Commons sie seit dem Live-Check vom 14.12.2026).

  Links auf andere Hosts, etwa eine fremde Vorschau-URL, werden verworfen. Die Tracking-Parameter `utm_*`, die Commons an die Links hängt, werden entfernt.
- **ID ist die Seiten-ID:** Sie besteht nur aus Ziffern und bleibt bei Umbenennungen der Datei gleich. Dateititel wie `File:…` werden als ID abgewiesen.
- **Medienarten:**

  | Commons | BlueDotAtlas |
  | --- | --- |
  | `BITMAP` | Bild |
  | `DRAWING` (z. B. SVG) | Grafik |
  | `VIDEO` | Video |
  | `AUDIO` | Audio |

  PDFs und Office-Dateien fallen weg. Wird genau eine Art gesucht, hängt der Adapter `filetype:…` an. Suchoperatoren aus dem Suchtext (`insource:` usw.) werden entfernt.
- **Übernommene Metadaten:**
  - Titel (`ObjectName`, sonst der Dateiname ohne Endung);
  - Beschreibung und Urheber (`Artist`), beide aus HTML in Klartext umgewandelt;
  - Datum, nur wenn es eindeutig ist;
  - Kategorien als Schlagworte;
  - Breite, Höhe, Größe und Dauer.
- **Dateien:**
  - `original` (Originaldatei mit Typ, Maßen, Größe, Dauer);
  - `preview` (500-px-Vorschau).

## Nutzungsbedingungen

Quelle: [Commons: Reusing content outside Wikimedia](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en), Stand 14.12.2026. Zusammenfassung schon im Anbieterregister 015 ([vendor-registry](../providers/vendor-registry.md)).

- Die Lizenz gilt **pro Datei** und steht auf ihrer Commons-Seite. Commons ist keine einheitliche „alles frei“-Lizenz.
- Wer eine Datei weiterverwendet, nennt Titel, Urheber, Quelle und Lizenz mit Link.
- Share-alike-Bedingungen gehen auf Bearbeitungen über.
- Persönlichkeits-, Marken- und Hoheitszeichenrechte gelten unabhängig von der Lizenz.

Die Sandbox der Entwicklung erreicht Commons nicht. Deshalb ruft der Live-Check in CI die Bedingungsseite bei jedem Lauf ab und prüft, ob sie weiterhin Namensnennung, Lizenz, Urheber, Share-alike und Persönlichkeits- bzw. Markenrechte behandelt. Ändert sich die Seite grundlegend, schlägt der Check fehl, und die Zusammenfassung muss neu geprüft werden.

## Lizenzregeln (DEC-152)

Alles ist nur ein **Vorschlag** für die Rechteprüfung (106). Der importierte Datensatz ist immer `unreviewed` und damit in allen Einsatzkontexten gesperrt (097).

| Lizenz der Datei (`License` / `LicenseShortName`) | Vorschlag | Hinweis |
| --- | --- | --- |
| CC0 | `cc0` | – |
| Public Domain (`pd`, `pd-…`) | `public_domain` | Credit wird trotzdem angeboten |
| CC BY x.y (auch portiert, z. B. `cc-by-2.5-de`) | `cc_by` | Credit ist Pflicht |
| CC BY-SA x.y | `cc_by_sa` | Share-alike: Der Film kann als Bearbeitung unter dieselbe Lizenz fallen, Entscheidung je Einsatz in der Rechteprüfung |
| NC oder ND (auch im Kurznamen) | **`unknown`** | Gesperrt: Ein monetarisierbarer, geschnittener Film kann diese Bedingungen nicht erfüllen |
| als „non-free“ markiert | **`unknown`** | Gesperrt |
| alles andere (GFDL allein, FAL, ohne maschinenlesbare Lizenz) | **`unknown`** | Handprüfung |
| Credit nötig, aber kein Urheber angegeben | **`unknown`** | Die Namensnennung kann nicht erfüllt werden |

`unknown` kann nie freigegeben werden (097, Dokumentationslücke `license_unknown`). Der Lizenzname der Datei bleibt für die Prüfung sichtbar.

Einschränkungen aus `Restrictions` werden als Hinweis übernommen und setzen die Drittmaterial-Warnung in der Detailansicht: `personality` (erkennbare Personen), `trademarked`, `insignia`, `ngo-logo`, `costume`, `currency` und unbekannte Werte.

## Credit-Zeile

Nach der Reuse-Anleitung von Commons (Titel, Urheber, Quelle, Lizenz mit Link):

```
“Titel” by Urheber, via Wikimedia Commons, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0)
```

Die Zeile wird beim Import als `attribution` der Lizenzrevision gespeichert. Das Rechte-Gate gibt sie in jedem Kontext als `credit` aus, damit sie später im Abspann und in der Quellenliste (142) landet.

## Bedienung

`/admin/media` listet Wikimedia Commons neben NASA mit Bedingungen und Prüfdatum. Die Suche fragt beide Anbieter parallel ab. Fällt einer aus, zeigt die Suche das als Anbieter-Status an, und der andere läuft weiter.

Die Details zeigen:
- Lizenz und Credit;
- Hinweise wie Share-alike, Persönlichkeitsrechte oder den Sperrgrund;
- die verfügbaren Dateien.

„Add to library“ übernimmt das Element als `unreviewed`.

## Prüfung

- `packages/providers/tests/wikimedia-commons-101.test.mjs` (synthetische Antworten im API-Format) prüft:
  - Parameter, Rang und Filter;
  - Lizenzregeln einschließlich NC/ND/GFDL/fehlender Urheber;
  - Credit-Zeile, Fehler und fremde Hosts;
  - den Weg bis zum gesperrten 097-Datensatz.
- `scripts/check-commons-101.mjs` läuft in CI mit `BDA_101_LIVE=1` gegen das echte Commons:
  1. Bedingungsseite abrufen;
  2. suchen, wobei mindestens die Hälfte der Treffer eine geladene Vorschau von `thumb.wikimedia.org` haben muss, mit Link zur Dateiseite;
  3. Lizenzvorschläge der ersten Treffer prüfen, wobei NC/ND immer `unknown` ist;
  4. eine CC-BY- oder CC-BY-SA-Datei aus mehreren Suchen (Satellitenbilder sind meist gemeinfrei, Fotos oft CC; sieben breite Suchbegriffe, weil sich die Reihenfolge bei Commons ändert) mit Credit-Zeile als `unreviewed` importieren, mit Credit in allen sechs Kontexten.

  Ohne Netz (Sandbox) muss der Ausfall als Anbieter-Status erscheinen.

  Schlägt die Live-Suche in CI fehl, fragt der Test die Such-API direkt ab und nennt das Anbieter-Ergebnis mit HTTP-Status (z. B. 403 oder 429) in der Fehlermeldung. So ist eine Sperre durch Commons von einem Fehler im Adapter zu unterscheiden.

  Kurze Ausfälle bei Commons (Netzabbruch, 5xx, fehlgeschlagene Suche) wiederholt der Live-Check je bis zu zweimal mit Pause. Jede Wiederholung steht mit Fehlercode in der PASS-Ausgabe; ein dauerhafter Fehler lässt den Check weiter scheitern.

## Grenzen

- Commons liefert keine Gesamttrefferzahl für die Generator-Suche, deshalb steht dort nur „n shown“.
- Videos liegen meist als WebM/Ogg vor. Ob der Renderer sie direkt verwenden kann oder ob sie umgewandelt werden müssen, regelt 105 (Download und Cache).
- Die Lizenzvorschläge ersetzen keine Prüfung der Dateiseite. Insbesondere bei Share-alike entscheidet die Rechteprüfung je Einsatz.
