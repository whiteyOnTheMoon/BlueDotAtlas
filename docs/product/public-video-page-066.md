# 066 – Video-Detailseite und Player

**Roadmap:** 066 · **Issue:** #90 · **Entscheidung:** DEC-087

## Ergebnis

`/videos/<slug>` zeigt einen veröffentlichten Film:
- responsiver HTML5-Player (`controls`, `playsInline`, `preload="metadata"`, 16:9);
- Titel, Datum und Laufzeit;
- Poster, wenn vorhanden, sonst das Ersatzbild `/brand/poster-fallback.svg`;
- optionale Untertitel als WebVTT-Spur.

Die Karten der Startseite zeigen das Poster, sobald eines existiert.

Alles, was nicht öffentlich ist, ergibt dieselbe 404 wie ein unbekannter Slug: unveröffentlicht, in Prüfung, geplant, Rechte nicht `cleared`, gelöscht. Das gilt für die Seite und für alle Medien-Routen.

## Medien-Routen (nur GET/HEAD, sonst 405)

| Route | Inhalt | Quelle |
| --- | --- | --- |
| `/videos/<slug>/media` | MP4, Range 206/416 | Hauptdatei des Videos (`final_artifact_id`) |
| `/videos/<slug>/poster` | JPG/PNG/WebP, ≤ 8 MiB | neuestes `thumbnail`-Artefakt derselben Projektversion, Rechte `cleared` |
| `/videos/<slug>/subtitles` | WebVTT, ≤ 2 MiB | neuestes `subtitle`-Artefakt (`.vtt`) derselben Projektversion, Rechte `cleared` |

- **Nachschlagen:** jede Anfrage über `getPublishedVideo` (`@bluedotatlas/db/public`).
- **Cache:** `Cache-Control: public, no-cache` mit ETag (SHA-256). Ein zurückgezogener Film ist sofort nicht mehr abrufbar, der CI-Test prüft das.
- **Datenschutz:** Speicherpfade, Hashes und interne IDs erscheinen nie im HTML.
- **Speicher:** dieselbe private Ablage wie der Admin-Player (`/bda-media`, nur lesend). Die Speicherschicht erlaubt jetzt `.vtt` unter `uploads/`.

## Grenzen

- **Untertitel-Sprache:** fest „English“. Sprache und Beschreibung modelliert 067.
- **Rechtliche Freigabe:** Es gibt noch keine Admin-Funktion zum Veröffentlichen (067 ff.). Der Hurrikanfilm bleibt privat und `unreviewed`; vor einer Veröffentlichung ist die Rechteprüfung nötig.

## Tests

- **`public-library.integration.test.ts`:** Treffer mit Poster und Untertiteln; ungeprüfte, gelöschte und Nicht-VTT-Begleitdateien werden ignoriert; gelöschtes Video, gelöschte Hauptdatei, in Prüfung und unbekannt ergeben `null`; Slug-Prüfung.
- **`check-routes-064.test.mjs`:** Seite und Medien-Routen sind im Zugriffsvertrag eingetragen, nur lesend und nur über `getPublishedVideo`.
- **`check-video-066.mjs`** (CI-Job „046 guarded PostgreSQL queue …“):
  - Aufbau: echtes synthetisches MP4 (FFmpeg-Testbild mit Ton), Produktions-Build, PostgreSQL, isolierte Ablage.
  - Auslieferung: 200/206/416/HEAD/405/400, Datei SHA-gleich, Poster und WebVTT.
  - Ersatzposter, wenn kein Poster existiert; alle versteckten Fälle ergeben 404.
  - Chrome Desktop 1440 px und iPhone 13 (hell/dunkel): Film spielt ab, Springen funktioniert, Untertitel-Cue geladen, keine Konsolenfehler.
  - Nach dem Zurückziehen sofort 404.
  - Screenshots als Artefakt `bda-066-public-video-page`.
