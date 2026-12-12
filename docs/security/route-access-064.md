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

## Neuer VPS: Admin-Player (UID)

Auf dem neuen VPS gehört der private Medienordner dem Server-Benutzer `ap` (UID 1001). Der Web-Container lief fest als UID 1000 und durfte die Dateien deshalb nicht lesen; die Speicherschicht liefert nur Dateien aus, die dem eigenen Prozess gehören. `compose.yml` startet `web` jetzt als `${BDA_WEB_UID:-1000}:${BDA_WEB_GID:-1000}`.

Auf dem neuen VPS, mit Freigabe des Betreibers:

1. In `~/www/blueDotAtlas/.env` eintragen: `BDA_WEB_UID=1001` und `BDA_WEB_GID=1001` (Werte von `id -u` / `id -g` des Benutzers `ap`).
2. `web` mit dem neuen Stand neu bauen und neu starten (betrifft nur `web`; `db` und `cloudflared` bleiben unberührt).
3. Film mit `run-import-063.sh --import PROJECT_ID` übernehmen und im Admin unter *Projekt → Video* ansehen.
