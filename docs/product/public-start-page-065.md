# 065 – Öffentliche Startseite

**Roadmap:** 065 · **Issue:** #89 · **Entscheidung:** DEC-086

## Ziel

Besucher verstehen die Seite sofort als BlueDotAtlas-Videothek: Logo, kurzer Claim, Raster der Filme. Keine Nachrichtenlisten, kein überladenes Menü.

## Aufbau (`apps/web/src/app/page.tsx`)

- **Kopf:** Logo und ein einziger Navigationspunkt *Library*. Der Studio-Login steht unauffällig in der Fußzeile.
- **Hero:** „The Planet Has a Story.“, ein Satz zum Inhalt, Knopf *Watch the films* (springt zum Raster).
- **Raster:** bis zu 24 Karten (16:9-Fläche mit Abspielsymbol, Laufzeit, Titel, Datum), neueste zuerst. Jede Karte verlinkt auf `/videos/<slug>`. Die Seite selbst kommt mit 066, bis dahin ist Prefetch abgeschaltet.
- **Leerer Zustand:** „The first films are in production.“, solange nichts veröffentlicht ist.
- **Datenbank nicht erreichbar:** HTTP 200 mit dem neutralen Hinweis „The library is briefly unavailable.“, nie eine Fehlerseite.
- **Favicon:** Logo-Zeichen als `app/icon.svg`.

## Welche Videos erscheinen

`listPublishedVideos` (`packages/db/src/public-library-service.ts`, Import nur über `@bluedotatlas/db/public`) listet ein Video nur, wenn **alle** Bedingungen gelten:

1. `status = 'published'`
2. `slug` gesetzt
3. `published_at` gesetzt und nicht in der Zukunft
4. Hauptdatei (`final_artifact_id`) hat Rechte-Status `cleared`
5. Projekt nicht gelöscht

Ausgegeben werden nur Titel, Slug, Laufzeit und Veröffentlichungsdatum, keine IDs, Speicherpfade oder Rechtenotizen. Die feinere Sichtbarkeitslogik (Entwurf, geplant, zurückgezogen) folgt mit 067.

Der abgenommene Hurrikanfilm erscheint hier **nicht**: Er ist privat, `unreviewed` und unveröffentlicht. Vor jeder Veröffentlichung ist die Rechteprüfung nötig.

## Tests

- `packages/db/tests/public-library.integration.test.ts`: Entwurf, nur „ready“, Rechte ungeprüft, geplant, ohne Slug und gelöschtes Projekt bleiben unsichtbar; Reihenfolge, Felder, Obergrenze.
- `scripts/check-routes-064.test.mjs`: Die Startseite importiert nur die öffentliche Bibliothek; der öffentliche DB-Einstieg exportiert keine Schreib- oder Admin-Funktionen.
- `scripts/check-public-065.mjs` (CI, Produktions-Build + PostgreSQL + Chrome): synthetische Filme im Raster, versteckte nie im HTML, keine internen Daten; 1440/390 px hell/dunkel ohne horizontales Scrollen und ohne Konsolenfehler; leerer Zustand; Datenbank aus → 200 mit Hinweis. Screenshots als CI-Artefakt `bda-065-public-start-page`.

## Abnahme

13.12.2026: `web` auf dem VPS mit #272 neu gebaut; der Betreiber hat die Startseite im Browser abgenommen („passt alles, weiter gehts“). 065 ist abgeschlossen.
