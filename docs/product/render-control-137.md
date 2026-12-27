# 137 – Rendersteuerung und Fortschritt

**Issue:** #161 · **Entscheidung:** DEC-168 · **Status:** zur Abnahme

## Zweck

„Generate Video“ in Studio-Schritt 7 startet einen echten Render. Der Render läuft im Worker und hängt nicht am Browser. Der Redakteur sieht Status, Fortschritt, eine unverbindliche Restzeit und das Protokoll. Er kann einen Render abbrechen und einen abgebrochenen oder fehlgeschlagenen Render erneut starten. Ein fertiger Film lässt sich im Studio abspielen und als MP4 herunterladen.

## Ablauf

1. **Start** (`POST /api/v1/projects/<id>/renders`, leerer Body): Der Server prüft denselben Preflight wie 136. Ist ein Pflichtpunkt rot, antwortet er mit `409 preflight_failed` und nennt die roten Punkte.
2. **Eingefrorene Eingaben:** Der Job speichert ein Manifest (`studio_film_137`, `studio-render-137-v1`) mit Szenenplan-Version und Hash, Skriptfassung, Take, Timing-Hash und Filmlänge. Je Projekt ist höchstens ein Render aktiv (`409 render_active`).
3. **Worker** (`apps/worker/dist/run-studio-render-137.js`):
   - Er holt Jobs per Lease (60 s, Heartbeat alle 2 s).
   - Er baut die Eingaben neu und prüft sie gegen das Manifest: Szenenplan-Hash, Narration mit identischem Timing-Hash, Mediendateien aus Bibliothek und Medien-Cache. Weicht etwas ab, endet der Job mit `inputs_changed`.
   - Aus dem Szenenplan wird ein Szenendokument V1:
     - vorn das Brand-Intro (2,5 s, mit Intro-Sound), hinten das Brand-Outro (6 s), wie im Hurricane-Film (DEC-190);
     - eine Einstellung je Szene;
     - Fotos abwechselnd mit Ken-Burns- und Rückwärtsfahrt, Videos mit leichter Kamerafahrt, beide mit Credit-Zeile;
     - **Ein Video in jeder Szene (DEC-191):** Vorrang hat das eigene Video der Szene. Fehlt es, läuft der Clip der Vorszene weiter, höchstens über 3 Szenen und solange er reicht. Sonst zeigt die Szene das nächstgelegene andere Video des Films, ab der Stelle, an der es zuletzt lief. Fotos gibt es nur, wenn der Film gar kein Video hat. Eine Texttafel erscheint nur ganz ohne Bild.
     - Überblendungen von 10 Frames.
   - Die Narration beginnt nach dem Intro.
   - Der Worker erzeugt einen eigenen Musikteppich mit `scripts/generate-music-063.py`, synthetisch und ohne Lizenzfragen.
     - Die Musik setzt nach dem Intro ein, duckt unter der Stimme und blendet vor dem Ende aus.
     - Fehlt der Generator, rendert der Worker ohne Musik und vermerkt das im Protokoll. Das ist ein Hinweis, kein Blocker.
   - Er rendert mit dem Scene-V1-Renderer (FFmpeg, rsvg, kein Browser, kein Internet), mit dem Dokumentar-Look (`--grade`). Der Look gilt nicht für die Brand-Clips.
4. **Prüfung und Abschluss:** Der Worker vergleicht ffprobe-Dauer und Receipt-SHA-256 und legt den Film als `rendered/jobs/<job>.mp4` ab. Artefakt, Video (`rendered`) und Job (`succeeded`) werden in einer Transaktion festgeschrieben. Der Film bleibt privat (`rights_status` ungeprüft), nichts wird veröffentlicht.

## Steuerung

| Aktion | Wirkung |
| --- | --- |
| Abbrechen (`POST …/renders/<job>/cancel`) | Wartend: sofort abgebrochen. Laufend: Abbruchwunsch; der Worker beendet den Renderer beim nächsten Heartbeat, verwirft Teilergebnisse und meldet `cancelled`. Fertige oder schon beendete Jobs: `409 render_state`. |
| Erneut starten (`POST …/renders/<job>/retry`) | Nur für den neuesten Job, nur wenn er fehlgeschlagen oder abgebrochen ist. Erzeugt einen neuen Job mit frischem Preflight und Verweis `retryOf`. |
| Worker stirbt | Nach Ablauf der Lease markiert der nächste Workerlauf den Job als `failed` (`lease_expired`). Es gibt keinen automatischen Neustart; der Redakteur startet ihn bewusst neu. |

## Fortschritt, Restzeit, Protokoll

- Fortschritt:
  - 1 % beim Start;
  - 4 %, sobald die Eingaben bereit sind;
  - 5–85 % über die gerenderten Einstellungen;
  - 95 % nach dem Filmdurchlauf;
  - 100 % nach dem Festschreiben.

  Der Fortschritt läuft nie rückwärts.
- Restzeit (unverbindlich): Vor dem Start gilt der Benchmark 061 (11,9 Renderminuten je Filmminute). Ab 5 % Fortschritt wird aus der bisherigen Laufzeit hochgerechnet.
- Protokoll: Die Tabelle `render_job_events` ist append-only (Trigger). Sie hält die Ereignisse `queued`, `started`, `progress` (höchstens eines je 10 %), `cancel_requested`, `cancelled`, `failed`, `succeeded` und `retry` fest.

## Oberfläche

- Schritt 7 zeigt unter dem Render-Preflight das Panel „Render“: Status, Fortschrittsbalken, Restzeit, Protokoll, „Cancel render“ und „Retry render“, nach Abschluss Player und „Download MP4“, dazu frühere Renders.
- Während ein Render aktiv ist, aktualisiert sich das Panel alle 3 s. „Generate Video“ ist dann gesperrt und wird nach dem Ende wieder frei.
- Player und Download nutzen die geschützte Admin-Route `/api/v1/videos/<id>/file` (047).

## Wo gerendert werden darf

- **VPS:** `BDA_STUDIO_RENDER_137=TRUE` mit Produktionsdatenbank (`db`/`bluedotatlas`, nicht CI, nicht Test). Der Worker läuft als Dienst `studio-render` aus `compose.studio-render.yml`. Die Einrichtung braucht die Freigabe des Betreibers, siehe [Deployment](../infra/deployment.md).
- **Tests:** nur mit Wegwerf-Datenbank `bda_test` und isolierten Speicherwurzeln.
- **Sonst:** Der Start antwortet mit `403 render_not_enabled`.

## Prüfung

- Core: `packages/core/tests/studio-render-137.test.mjs` (Szenendokument, Frames, Übergänge, Medien, Restzeit).
- DB: `packages/db/tests/studio-render-137.integration.test.ts` (Freigabe-Flag, Warteschlange, Abbruch wartend und laufend, Lease, Fehlschlag, Retry-Regeln, Festschreiben, Lease-Ablauf, append-only).
- E2E: `scripts/check-studio-render-137.mjs`. Er prüft gegen den Produktionsbuild mit getrenntem Worker-Prozess:
  - „Generate Video“ startet den Render;
  - der Render wird während der Arbeit abgebrochen;
  - „Retry render“ startet ihn neu, dann wird der Browser geschlossen;
  - der Worker rendert trotzdem fertig (lokal ≈ 3 min für 29 s Film);
  - eine neue Sitzung spielt den Film ab und lädt ihn herunter: H.264 1920×1080, 30 fps, AAC, SHA-256 gleich dem Artefakt;
  - Guards, axe, 390 px.

## Grenzen

- Echte Karten- und Diagrammgrafiken aus 055/056 sind noch nicht an den Szenenplan angebunden. Seit DEC-190 leitet die Bildabsicht daher immer Footage ab. Grafik-Absichten gibt es nur noch von Hand, und auch sie zeigen ein Medium des Films.
- Kapitelmarken im Veröffentlichungspaket (141) sind um das Intro (2,5 s) verschoben. Die Filmlänge im Manifest enthält Intro und Outro.
- Ein abgebrochener Render startet nie von selbst neu. Ein Neustart rendert vollständig neu; die Wiederaufnahme aus 062 wird hier nicht genutzt.
