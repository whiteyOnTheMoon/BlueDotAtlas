# 105 – Medien-Download und lokaler Cache

**Issue:** #129 · **Entscheidung:** DEC-155 · **Status:** zur Abnahme

## Zweck

Medien, die für ein Projekt freigegeben sind, sollen lokal vorliegen, damit Vorschau und später der Render nicht vom Anbieter abhängen. Jede Datei wird nur einmal geladen, auf Länge und Hash geprüft und wie ein eigener Upload kontrolliert. Fehlt sie später, wird sie kontrolliert neu geladen.

## Ablauf

| Schritt | Wer | Was |
| --- | --- | --- |
| Auftrag | `web` | Die Freigabe in Schritt 4 (104) oder `POST /api/v1/media-cache { assetIds }` legt einen Eintrag `requested` an. Eigene Uploads sind schon lokal und werden übersprungen. |
| Download | `media-fetch` (Internet, kein ffmpeg) | Holt die größte Rendition (die, aus der das Asset importiert wurde) über die Host-Allowlist des Anbieters (098). Länge und SHA-256 werden beim Streamen geprüft, höchstens 500 MB. Ergebnis: `temp/fetch/<uuid>.bin`, Status `downloaded`. |
| Prüfung | `media` (ffmpeg, kein Internet) | Magic Bytes, ffprobe mit erzwungenem Demuxer, Stream-Urteil, Dekodiertest (wie 103). Danach eine neu gehashte Kopie nach `cache/media/<sha256>.<ext>`, Status `ready`. |
| Nutzung | `web` | Die Galerie zeigt den Cache-Status und spielt `ready`-Dateien lokal ab (`/api/v1/media-assets/<id>/file`). Jede Nutzung aktualisiert `last_used_at`. |

## Wiederverwendung

- Ein Eintrag `ready`, `requested` oder `downloaded` wird durch einen neuen Auftrag nicht verändert. Es gibt keinen zweiten Download.
- Vor jedem Download sucht `media-fetch` eine geprüfte Datei mit der bekannten SHA-256 des Assets: zuerst bei einem anderen Asset, dann unter dem eigenen alten Schlüssel. Wird sie gefunden, wird sie übernommen (`reuse_count`).
- Liefert ein anderes Asset dieselben Bytes, wird die vorhandene Datei verwendet. Es gibt keine zweite Prüfung und keine zweite Kopie.
- Die erste geprüfte Datei setzt `media_assets.file_sha256` (die Dateiversion für die Rechteprüfung, 097). Eine später gelieferte, andere Datei wird mit `hash_mismatch` abgewiesen.

## Fehler und Re-Fetch

- Der Medien-Worker prüft `ready`-Dateien einmal täglich neu (Größe und SHA-256, alle 5 min bis zu 20 Stück).
  - Bei `file_missing` geht der Eintrag sofort zurück in die Warteschlange. Die erwartete SHA-256 bleibt, eine andere Datei wird also nicht akzeptiert.
  - Bei `file_changed` wird nichts überschrieben. Der neue Versuch schlägt fehl und verlangt eine Prüfung durch den Betreiber.
- Vorübergehende Fehler (Anbieter nicht erreichbar, Drosselung) werden nach 5, 30 und 120 Minuten wiederholt, höchstens 3 Versuche. `Retry-After` wird beachtet. Danach gilt `attempts_exhausted`.
- Dauerhafte Fehler schlagen sofort fehl: `provider_not_found`, `too_large`, `empty_file`, `unsupported_format` (nur die sicheren Formate aus 103), `hash_mismatch`, `probe_failed`, `decode_errors`. Ein neuer Auftrag stellt fehlgeschlagene Einträge erneut ein.

## Ablauf von Dateien

| Art | Regel |
| --- | --- |
| Referenziert (für mindestens ein Projekt freigegeben) | läuft nie ab |
| Nicht referenziert | nach 14 Tagen ohne Nutzung `expired`; die 028-Bereinigung entfernt die Datei, sobald kein `ready`-Eintrag sie mehr nutzt |
| `temp/fetch` (geladen, nicht übernommen) | nach 24 h entfernt, sofern kein `downloaded`-Eintrag sie nutzt |

Die 028-Bereinigung entfernt nie MP4-Dateien (DEC-083). Abgelaufene MP4 bleiben bis zu einer geprüften MP4-Aufbewahrung liegen und werden bei einem neuen Auftrag direkt wiederverwendet.

## Datenmodell

Tabelle `media_cache` (Migration 0028), ein Eintrag je Asset:
- Status, Rendition, Fetch- und Cache-Schlüssel, Format, SHA-256, Größe, Grund, Versuche, nächster Versuch;
- Lease (`locked_by`/`locked_until`, `SKIP LOCKED`);
- `ready_at`, `last_used_at`, `verified_at`, `reuse_count`.

CHECKs erzwingen gültige Schlüssel (kein Pfad außerhalb von `cache/media` bzw. `temp/fetch`), Formate und vollständige Zustände. Jede Zustandsänderung durch einen Worker gelingt nur dem Lease-Halter.

## API

| Route | Zweck |
| --- | --- |
| `GET /api/v1/media-cache?status=` | Einträge (höchstens 200) mit Zählern und belegtem Platz |
| `POST /api/v1/media-cache` | `{ assetIds: [1–50] }`; neu oder erneut anfordern, nur same-origin, Antwort 202 |

## Tests

- `packages/db/tests/media-cache-105.integration.test.ts`:
  - Lease, Schutz durch den Lease-Halter, Wiederverwendung;
  - Re-Fetch bei fehlender Datei;
  - Back-off und Aufgeben, dauerhafte Fehler;
  - Ablauf mit Referenzen, CHECKs.
- `scripts/check-media-cache-105.mjs` (CI 073): echte Worker-Module mit ffmpeg, PostgreSQL und 028-Speicher gegen einen synthetischen Anbieter mit festem Host. Geprüft werden:
  - Download und Prüfung, kein zweiter Download;
  - gleiche Bytes nur einmal gespeichert;
  - fehlende Datei neu geladen;
  - `hash_mismatch`, GIF, beschädigtes MP4, verschwundenes Element, Drosselung mit drei Versuchen;
  - Ablauf und Bereinigung, referenzierte Dateien bleiben.
- `scripts/check-compose-029.mjs`: Regeln für `media-fetch`. Er braucht `media`, genau `edge` und `private_db`, das Image `worker` ohne ffmpeg, Grenzen, keine Ports und als Befehl nur den 105-Downloader.
