# Routen- und Zugriffstrennung (Roadmap 064)

**BlueDotAtlas · M05 · [Issue #88](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/88) · Stand 12.12.2026 · DEC-082**

Abnahme laut Roadmap: *Unveröffentlichte Medien und Admin-Daten können nicht anonym abgerufen werden.*

## Zugriffsvertrag

| Bereich | Routen | Schutz |
| --- | --- | --- |
| Öffentlich | `/` (später `/videos/[slug]`, nur veröffentlichte Videos – 066) | keine Admin-Daten, kein DB-Zugriff auf Admin-Tabellen |
| Login | `/admin/login`, `POST /api/auth/login`, `POST /api/auth/logout` | Same-Origin-Prüfung (CSRF) |
| Admin-Seiten | alles unter `/admin/(protected)/…` | Proxy prüft die DB-Sitzung **vor** dem Rendern (307 → Login); das geschützte Layout prüft erneut |
| Admin-API | `/api/v1/**`, `/api/admin/session` | Proxy prüft die DB-Sitzung (401); **jeder** Handler und **jede** Methode prüft sie erneut als erste Anweisung (`adminGate`) |
| Nur Entwicklung | `/preview/admin` | in Produktion 404 |
| Private Medien | nur über `GET /api/v1/videos/[id]/file` | Admin-Sitzung, `private, no-store`, Medienordner nur lesend eingebunden, nichts unter `apps/web/public` außer Brand-Assets |

## Nachweise

- **Statisch, in `pnpm test`:** [`scripts/check-routes-064.test.mjs`](../../scripts/check-routes-064.test.mjs). Jede Seite und jede API-Route muss klassifiziert sein; eine neue, nicht eingeordnete Route lässt den Test scheitern. Für jede `/api/v1`-Route wird jede HTTP-Methode bis zur Funktion in `apps/web/src/lib` verfolgt, die als erste Anweisung die Admin-Sitzung prüfen muss. Gegenprobe: Entfernt man die Prüfung aus `getVideoFile`, schlägt der Test fehl.
- **Laufzeit, in CI gegen `next start` + PostgreSQL:** [`scripts/check-access-064.mjs`](../../scripts/check-access-064.mjs) (Workflow `admin-auth-check`). 243 Prüfungen: alle 5 Admin-Seiten und 16 API-Routen × 7 Methoden, jeweils ohne Cookie und mit gefälschtem Cookie → Weiterleitung zum Login bzw. 401, nie cachebar, keine Daten im Body. Positivkontrolle mit synthetischem Admin: Login → 200, Video-Datei → 404 (nicht 401), nach Logout wieder 401.

## Gefundene und behobene Schwächen

1. **Admin-Oberfläche vor der Weiterleitung gestreamt:** Die globale Ladeanzeige (`app/loading.tsx`) startete das Streaming, bevor das geschützte Layout die Sitzung prüfte. Mit gefälschtem Cookie kam `/admin` deshalb mit HTTP 200 und der leeren Admin-Oberfläche (ohne Daten) plus einer Client-Weiterleitung zurück. Die Ladeanzeige liegt jetzt unterhalb des geschützten Layouts.
2. **Sitzungsprüfung vor dem Rendern:** Der Proxy prüft die Sitzung jetzt in der Datenbank statt nur das Vorhandensein des Cookies. Damit sind auch nicht exportierte Methoden (z. B. `POST /api/admin/session`, vorher 405 von Next.js) mit gefälschtem Cookie 401. Bei Datenbankausfall: APIs 503, Seiten → Login (fail closed).

## Neuer VPS: Admin-Player einrichten (DEC-082/083)

Auf dem neuen VPS gehört der private Medienordner dem Server-Benutzer `ap` (UID 1001). Der Web-Container lief fest als UID 1000 und durfte die Dateien deshalb nicht lesen; die Speicherschicht liefert nur Dateien aus, die dem eigenen Prozess gehören. `compose.yml` startet `web` jetzt als `${BDA_WEB_UID:-1000}:${BDA_WEB_GID:-1000}`. Der abgenommene v2g-Film hat 689 MiB; Langfilme sind bis 1,5 GiB erlaubt (DEC-083).

Befund am 12.12.2026: `web` lief nur mit `compose.yml` + `compose.cloudflare.yml`, ohne Medien-Anbindung und ohne `BDA_RENDER_046_VPS_PILOT_FILM`. Einmalige Einrichtung, jeder Schritt mit Freigabe:

1. `.private-046/media` anlegen (Rechte 0700, Eigentümer `ap`).
2. In `.env`: `BDA_WEB_UID`/`BDA_WEB_GID` (= `id -u`/`id -g`), `BDA_046_MEDIA_HOST=<absoluter Pfad zu .private-046/media>`. `BDA_WORKER_ENV_FILE` ist bereits für `compose.yml` gesetzt.
3. In der Web-Env-Datei: `BDA_RENDER_046_VPS_PILOT_FILM=TRUE`. Damit zeigt der Admin den Player; der Knopf für den 60-s-Piloten erscheint ebenfalls, ohne laufenden `renderer046film`-Worker bleibt ein solcher Auftrag aber nur in der Warteschlange.
4. Import-Image `bluedotatlas-renderer046film:local` aus dem aktuellen `main` bauen (Ziel `pilot046ffmpeg`, Build-Argument `BDA_PILOT_046_GIT_SHA=$(git rev-parse HEAD)`).
5. **Einmal** nur `web` neu bauen und starten, jetzt mit `-f compose.yml -f compose.cloudflare.yml -f compose.render-046.yml` (`up -d --build --no-deps web`). `compose.render-046.yml` verlangt dabei `BDA_PILOT_046_GIT_SHA=$(git rev-parse HEAD)` in der Umgebung. `db`, `cloudflared` und Worker bleiben unberührt.
6. Prüfen: `web` healthy, UID 1001, Medienordner nur lesend unter `/bda-media`, `/` 200, `/admin` ohne Login → Login.
7. `run-import-063.sh --check <Projekt-UUID>`, dann `BDA_FILM_063_IMPORT=TRUE run-import-063.sh --import <Projekt-UUID>`; im Admin *Projekt → Video* öffnen.

**Ergebnis 12.12.2026:** Schritte 1–7 auf dem VPS bestanden. Der v2g-Film ist bitgleich importiert (SHA-256 `c7a703670c1228ac1928eda6ca006c6c925ec15ee14b2c45127330b581b6c287`, 723 281 271 Bytes, privat, `unreviewed`). `db` und `cloudflared` liefen durchgehend weiter.

**Wichtig für spätere Arbeiten an `web`:** In `.env` nennt `COMPOSE_FILE` nur `compose.yml` und `compose.cloudflare.yml`. Ein einfaches `docker compose up -d web` würde den Medienordner wieder abhängen. `web` deshalb immer mit `-f compose.yml -f compose.cloudflare.yml -f compose.render-046.yml` und gesetztem `BDA_PILOT_046_GIT_SHA` starten.

**Link zum Player (DEC-084):** Importierte Langfilme haben keinen Auftrag in der 046-Warteschlange. Deshalb fehlte auf der Projektseite der Knopf *Open private video preview*. Die Projektseite fragt jetzt zusätzlich `/api/v1/projects/<id>/videos` ab und zeigt den Knopf, sobald das Projekt ein gespeichertes privates Video hat. Der Player benennt importierte Filme als *Private long film (063 import)*.

**Abnahme 13.12.2026 (DEC-085):** `web` mit #270 neu gebaut; der Knopf *Open private video preview* erscheint auf der Projektseite, der Film startet, Ton und Vorspulen funktionieren. 064 ist abgeschlossen.
