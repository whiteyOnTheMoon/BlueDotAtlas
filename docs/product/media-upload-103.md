# 103 – Eigener Medien-Upload

Stand: 14.12.2026 · DEC-153 · Issue [#127](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/127)

Abnahme laut Roadmap: Manipulierte oder beschädigte Dateien werden nicht in Renderer-Pfade aufgenommen.

## Ablauf

1. **Upload** auf `/admin/media/upload` (Link aus der Mediensuche).
   - Der Browser schickt die Datei als einzelne Anfrage, ohne Multipart, mit Fortschrittsanzeige.
   - Die Route `POST /api/v1/media-uploads` ist nur für Admins und nur same-origin erlaubt.
2. **Vorprüfung in der Route, bevor gespeichert wird:**
   - `Content-Length` ist Pflicht und darf höchstens 95 MB betragen.
   - Die ersten 64 Bytes (Magic Bytes) müssen ein erlaubtes Format ergeben.
   - Der angegebene Dateityp muss zum Inhalt passen.
   - Das Upload-Kontingent darf nicht überschritten werden.

   Abgewiesene Anfragen speichern **nichts** und antworten mit 411, 413, 415 oder 507.
3. **Quarantäne:**
   - Die Bytes werden gestreamt, nie ganz im Speicher gehalten, und landen unter `temp/quarantine/<uuid>.bin` im privaten Medienordner (028: kein Symlink, Datei 0600, Budget).
   - Gespeichert werden SHA-256, Größe und Anzeigename (nur der letzte Namensteil, bereinigt, höchstens 120 Zeichen). Der Dateiname wird nie als Pfad verwendet.
   - Die Zeile `media_uploads` hat den Status `quarantined`.
4. **Medien-Worker** (`media`, ffmpeg, ohne Internet) prüft jede Datei:
   1. Größe der gespeicherten Datei gegen den Upload;
   2. Magic Bytes erneut;
   3. `ffprobe` mit **erzwungenem Demuxer** passend zur Signatur und `-protocol_whitelist file`, also ohne Playlists, ohne Netz und ohne Bildmuster;
   4. Stream-Urteil: Container passt zur Signatur, erlaubte Codecs, Anzahl der Streams, keine Anhänge und keine Untertitel-Streams, Maße 16–16 384 px (Bild) bzw. 64–8192 px (Video), Dauer 0,1 s bis 4 h;
   5. **Dekodiertest** mit `ffmpeg -xerror -f null`: Bilder und Audio ganz, Video die ersten 60 s. Jede Fehlermeldung führt zur Ablehnung.
   6. Duplikatprüfung über SHA-256 gegen alle Medien der Bibliothek.
5. **Angenommen:**
   - Der Worker kopiert die Datei neu gehasht nach `uploads/library/<sha256>.<ext>`. Eine nach der Prüfung ausgetauschte Datei hätte einen anderen Hash und wird abgelehnt.
   - Die Datei wird als Medium mit Provider `own_upload` registriert, mit SHA-256, Maßen und Dauer.
   - Die Rechte sind **`unreviewed`** mit der Lizenzart `unknown`. Ein eigener Upload ist nicht automatisch freigegeben: Wer die Aufnahme gemacht hat und unter welchen Bedingungen sie genutzt werden darf, wird in der Rechteprüfung (106) dokumentiert.
6. **Abgelehnt:** Die Gründe stehen in der Liste, und die Datei kommt nie in `uploads/library`. Quarantäne-Dateien bearbeiteter Uploads werden nach einem Tag gelöscht. Das läuft über die 028-Bereinigung mit DB-Referenzprüfung, und noch offene Uploads werden nie gelöscht.

Die Zeilen in `media_uploads` sind die Prüfspur:
- Nur `quarantined` darf sich ändern, und nur in einen Endzustand.
- Datei-Angaben (Hash, Größe, Format, Name) sind unveränderlich.
- Löschen ist gesperrt (Trigger).
- CHECKs erzwingen gültige Schlüssel, Formate und konsistente Endzustände: `accepted` nur mit Medium und Bibliotheksdatei, `rejected` nur mit Gründen.

## Formate und Grenzen

| Format | Art | erkannt an | Codecs |
| --- | --- | --- | --- |
| JPEG | Bild | `FF D8 FF` | mjpeg |
| PNG | Bild | PNG-Signatur | png |
| WebP | Bild | `RIFF…WEBP` | webp |
| MP4 | Video | `ftyp` mit isom/iso2–9/mp41/mp42/avc1/M4V/dash | Video h264, hevc, vp8, vp9, av1, prores, mpeg4; Audio aac, opus, vorbis, mp3, pcm, alac |
| QuickTime MOV | Video | `ftyp qt  ` | wie MP4 |
| WebM | Video | EBML mit Doc-Type `webm` | wie MP4 |
| WAV | Audio | `RIFF…WAVE` | pcm s16/s24/s32/f32 |
| MP3 | Audio | `ID3` oder MPEG-Frame-Sync | mp3 (Cover-Bild erlaubt) |

Abgewiesen werden unter anderem SVG (kann Skripte enthalten), GIF, TIFF, HEIC, PDF, HTML, AVI und allgemeines Matroska.

- **Höchstens 95 MB pro Datei:** Studio läuft über den Cloudflare-Tunnel, und Cloudflare nimmt pro Anfrage höchstens 100 MB an. Größeres Material kommt später über einen Upload in Teilstücken oder einen Anbieter-Import.
- **Kontingent:** 10 GB für eigene Uploads (`BDA_MEDIA_UPLOAD_QUOTA_BYTES`), innerhalb des 20-GB-Medienbudgets aus 028.

## Betrieb (VPS, DEC-153)

Der Upload ist ein **Opt-in-Overlay** `compose.media.yml`.
- `web` bekommt den privaten Ordner `./.data/media-library` unter `/bda-library` und `BDA_MEDIA_LIBRARY=TRUE`.
- Der neue Dienst `media` (Image-Stufe `worker046` mit ffmpeg) läuft:
  - ohne Internet, nur im Netz `private_db`;
  - read-only, ohne Capabilities;
  - mit 0,5 CPU und 512 MB;
  - als derselbe Benutzer wie `web`.
- Der Compose-Sicherheitscheck 029 prüft diese Regeln.

Ohne das Overlay meldet die Upload-Seite „Upload storage temporarily unavailable“. Die Einrichtung steht in [deployment.md](../infra/deployment.md#eigene-medien-hochladen-103-dec-153).

## Prüfung

- `packages/core/tests/media-upload-103.test.mjs`:
  - Signaturen, darunter SVG, GIF, PDF, HTML, Matroska, HEIC und abgeschnittene Köpfe;
  - Vorprüfung, Anzeigenamen (Pfade, Steuer- und Bidi-Zeichen);
  - Stream-Urteil mit Polyglots, falschen Containern, Anhängen, Maßen und Dauer.
- `packages/db/tests/media-uploads-103.integration.test.ts`:
  - Lease, damit zwei Worker nie dieselbe Datei prüfen;
  - Ablehnung nur durch den Lease-Halter;
  - Endzustand unveränderlich, Löschen gesperrt;
  - Annahme als `own_upload` mit gesperrten Rechten;
  - Datenbankgrenzen.
- `scripts/check-media-upload-103.mjs` läuft in CI mit Chrome und dem echten Worker, mit synthetischen ffmpeg-Dateien:
  - JPEG, MP4 und WAV werden angenommen.
  - Ein abgeschnittenes MP4, ein MP4 mit zerstörten Bilddaten und ein PNG/HTML-Polyglot werden abgelehnt und liegen **nicht** in der Bibliothek.
  - Eine doppelte Datei wird als Duplikat abgelehnt.
  - Ein umbenanntes JPEG und ein SVG werden schon vor dem Speichern abgewiesen.
  - Schutzregeln greifen, axe meldet 0 Verstöße.
- `scripts/check-compose-029.test.mjs` prüft das Media-Overlay: kein Internet, nur der Projektordner, Nicht-root, nur der 103-Prüfer.

## Grenzen

- Nur ein Upload je Anfrage, bis 95 MB.
- Der Dekodiertest prüft bei Videos die ersten 60 s. Fehler weiter hinten fallen erst beim Rendern auf; dort prüft der Renderer erneut.
- Keine Virenprüfung. Die Dateien werden nur von ffmpeg gelesen und nie ausgeführt oder ausgeliefert.
