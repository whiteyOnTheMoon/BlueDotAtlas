# Produktion des 9-Minuten-Hurrikanfilms (privat)

**BlueDotAtlas · Roadmap 063 ([Issue #87](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/87)) · DEC-067/068/069 · Stand 03.12.2026**

Aus [Skript V1](hurricanes-9min-script-v1.md) (freigegeben), den freigegebenen Clips ([Rechte-Manifest](../../assets/film/rights-manifest-063.json)) und den V2-Pilotmedien entsteht ein privater Film von **8,64 Minuten**. Es wird nichts veröffentlicht.

## Wie der Film gebaut wird

1. **Sprachspur** ([`generate-tts-063.py`](../../scripts/generate-tts-063.py)):
   - liest den Sprechtext direkt aus dem freigegebenen Markdown-Skript: 7 Kapitel, 41 Absätze, 885 Wörter;
   - nutzt dasselbe gepinnte lokale Kokoro wie V2 (`bm_george`, Tempo 0,9) und spricht **Satz für Satz**;
   - setzt Pausen: 0,6 s zwischen Sätzen, 1,2 s zwischen Absätzen, am Kapitelende 8 s Bild ohne Sprache. Sätze mit mehr als 24 Wörtern werden einmal an einem Doppelpunkt oder Gedankenstrich geteilt (0,3 s Pause); das hält den Speicher klein;
   - Ergebnis: **2,27 Wörter/s** im Mittel (050: ≤ 2,3) und 6,5 min reine Sprache.
2. **Messwerte als Taktgeber (053):** Die gemessenen Frames jedes Absatzes und jeder Satzpause stehen in [`hurricanes-9min.narration-timing.json`](hurricanes-9min.narration-timing.json).
3. **Szenenplan** ([`hurricanes-9min-shots.json`](hurricanes-9min-shots.json)) legt pro Einstellung fest:
   - Bild und Einstiegspunkt;
   - Kamerafahrt;
   - Einblendungen;
   - bis zu welchem Absatz die Einstellung läuft.
4. **Builder** ([`build-scene-063.mjs`](../../scripts/build-scene-063.mjs)) erzeugt daraus das Szenendokument [`hurricanes-9min.scene.json`](hurricanes-9min.scene.json):
   - Schnitte liegen nur in Sprechpausen, bei geteilten Absätzen genau in der Satzpause;
   - Kapitel beginnen mit Dip-to-Black (18 Frames), innerhalb eines Kapitels wird mit Crossfade gewechselt (12 Frames), in die Atempause mit Crossfade (24 Frames);
   - jede Einstellung wird gegen die Länge ihrer Quelle geprüft.
5. **Render** mit dem gestreamten, wiederaufnehmbaren Scene-Renderer (061/062).

## Kennzahlen des Szenendokuments

| Größe | Wert |
| --- | --- |
| Länge | 15.558 Frames = **8,64 min** |
| Einstellungen | 47 (ohne Brand), **im Mittel 11,3 s** (60-s-Pilot: ≈ 5 s) |
| Bildanteile | ≈ 85 % Video (Vollbild, mit Einblendung, Karten, Atempausen), ≈ 5 % Infografik |
| Infografiken | Polo +90 kt; ACE 2018 vs. 2026 (proportionale Balken); Projektionen Regen +14 % und Intensität bis +10 % (GFDL) |
| Kapitel | eigene Bauchbinde „1 · The storm that exploded“ … „7 · What to take with you“ |
| Auflagen aus dem Manifest | K1 erst ab 5 s; Erin, Otis, Milton, Ida und Global Hawk immer beschriftet; keine Tonspur aus Clips |

## Ablauf auf dem VPS (jeder Schritt mit Freigabe)

1. `git pull --ff-only`, danach beide Images neu bauen (`pilot046ffmpeg` und `pilotv2tts`, Revisionslabel = HEAD).
2. Nur lesen: `bash scripts/run-film-063.sh --check`.
3. Sprachspur: `BDA_FILM_063_TTS_PRIVATE=TRUE bash scripts/run-film-063.sh --tts`. Erwartet ≈ 10–20 min bei 0,5 CPU. Die Vorabprüfung danach verlangt **exakt** dieselbe Timeline wie eingecheckt.
4. Film: `BDA_FILM_063_PRIVATE=TRUE bash scripts/run-film-063.sh --film`. Erwartet ≈ 1,5–2 h; nach einem Abbruch denselben Befehl erneut ausführen, er setzt fort.
5. `.private-046/film-063-01/scene-v1.mp4` privat herunterladen und ansehen.

**Isolation wie bei V2 und 061:**
- Container ohne Netz, schreibgeschützt, ohne Capabilities, 0,5 CPU.
- Limits: TTS 800 MiB, Film 512 MiB, kein Swap.
- Host-Zulassung über MemAvailable, Watchdog nur für den eigenen Container.
- Ausgabe ausschließlich in `.private-046/`.

## Nachweise in der Cloud-Sandbox (03.12.2026)

- **TTS im gepinnten Image mit 800-MiB-Limit:** PASS, kein OOM. Die WAV ist **bitgleich** zur lokal erzeugten Fassung (SHA in der Timing-Datei). Vorher haben ganze Absätze 1471 MiB gebraucht; Satz für Satz in je einem Prozess pro Kapitel sind es 732 MiB.
- **Vorabprüfung PASS:** echte 063-Clips (SHA), echte V2-Clips, echte Sprachspur. Die drei 036-Originale waren Platzhalter gleicher Länge.
- **Generalprobe des Renders: PASS.** 15.558 Frames, `30/1`, 93 Teile, Volldecode fehlerfrei, −20,6 LUFS, RAM-Spitze 319 MiB, 36 min auf einem Kern. Erwartung VPS (0,5 CPU, Faktor ≈ 2,3 wie bei 061): **≈ 1,5 h**.
- **Korrekturen nach Sichtung des Kontaktabzugs:**
  - Milton (2024) und Ida (2021) tragen eingebrannte Datumsangaben und bekommen deshalb wie Erin und Otis eine Beschriftung mit Name und Jahr; der Test prüft das.
  - In Kapitel 4 („Pazifik-Rekord“) zeigt die Einstellung jetzt Polo statt Milton aus dem Golf von Mexiko.
  - Die Probe lief mit dem Stand vor diesen beiden Korrekturen. Die Vorabprüfung des korrigierten Plans ist bestanden.

## Noch offen

- Musikbett (gesonderte Rechte- und Kostenfreigabe).
- Farbkorrektur (057).
- Hörprüfung und Sichtung durch den Betreiber.
- Vor einer Veröffentlichung: CIRA-Erlaubnis oder Ersatz, Rechte und Quellen-Wortlaut erneut prüfen.

## V2 – Überarbeitung nach Abnahmebericht 1 (DEC-070/071, Stand 05.12.2026)

| Kritik (Review 1) | Umsetzung in V2 |
| --- | --- |
| Drehbuch nicht fesselnd | [Skript V2](hurricanes-9min-script-v2.md): Cold Open, Spannungsbogen, 1121 Wörter mit zusätzlichen belegten Polo- und Saison-Details |
| Stimme einschläfernd, Tempo höher | Kokoro **af_heart** (US), Tempo 0,92: 2,68 Wörter/s (V1 2,27) |
| Pausen zu lang | 0,4 s zwischen Sätzen, 1,0 s zwischen Absätzen, **3,0 s Stille zwischen Kapiteln** (V1 ≈ 11 s); Test prüft das |
| Musik fehlt | eigenes, per Code erzeugtes Ambient-Musikbett ([`generate-music-063.py`](../../scripts/generate-music-063.py)), blockweise erzeugt (158 MiB), unter der Stimme per Sidechain abgesenkt (043) |
| Farbkorrektur | einheitlicher Look (057 Teil 2) für Footage und Karten, nicht für Brand-Clips und eigene Grafiken |
| Clips wiederholen sich | 20 freigegebene Clips plus V2- und 036-Medien, **28 verschiedene Quellen**; **kein Quellausschnitt doppelt** (automatische Prüfung) |
| Clip-Intros sichtbar | jeder Clip startet bei **≥ 3 s** (Ausnahme CIRA: ohne Vorspann, am Kontaktabzug geprüft) |

**Kennzahlen V2:**
- [`hurricanes-9min-v2.scene.json`](hurricanes-9min-v2.scene.json): **8,15 min**, 57 Einstellungen, Ø 9,7 s.
- Bildanteile: ≈ 90 % Video und Karten, ≈ 5 % Infografik.
- Fremde Stürme (Calvin, Idalia, Helene, John, Ian, Milton, Ida, Erin, Otis) sind immer mit Name und Jahr beschriftet.

**Generalprobe in der Sandbox (05.12.2026): PASS**
- 14.674 Frames, 113 Teile, Volldecode fehlerfrei, −21,1 LUFS, RAM-Spitze 394 MiB.
- 63 min auf einem Kern; erwartet werden auf dem VPS ≈ 2–2,5 h, mit Wiederaufnahme nach Abbruch.
- Die 036-Originale waren dabei Platzhalter.
- **Korrekturen nach Sichtung des Kontaktabzugs (nicht neu gerendert, Builder, Tests und Vorabprüfung grün):**
  - K17 (Golf-Tiefenfahrt) entfernt, weil er eingebrannte Simulationswerte zeigt.
  - Eine Überlappung von Bauchbinde und Infobox in Kapitel 3 behoben; ein neuer Test verhindert solche Überlappungen.

**VPS:** wie V1, aber mit `BDA_FILM_063_VARIANT=v2`. Ausgabe in `.private-046/film-063v2-tts-01/` und `.private-046/film-063v2-01/`; der V1-Film bleibt unangetastet.


## Film im Browser ansehen (Import in den Admin-Player, DEC-074)

Ein fertig gerenderter Film (`run-film-063.sh --film`) liegt nur als Datei in `.private-046/film-063…-01/`. Damit er im geschützten Admin-Player (`/admin/projects/<Projekt-ID>/video`, Roadmap 047) läuft, wird er einmalig importiert:

- **`scripts/run-import-063.sh --check <Projekt-ID>`**: nur lesend. Prüft, ob Film und Receipt vorhanden sind, ob die Datei höchstens 1,5 GiB hat (Langfilm-Grenze, DEC-083; der abgenommene v2g-Film hat 689 MiB), ob die Image-Revision stimmt und ob die Compose-Konfiguration vollständig ist.
- **`BDA_FILM_063_IMPORT=TRUE scripts/run-import-063.sh --import <Projekt-ID>`**: einmaliger `compose run --rm` des Dienstes `import063`. Er nutzt das Image von `renderer046film` und bindet den Filmordner nur lesend ein.
  - Der Dienst prüft den Film gegen seine Receipt: SHA-256, Größe, Bildanzahl und `publicationAuthorized: false`. Dazu prüft er mit ffprobe H.264 1920×1080 bei 30/1 plus AAC und eine Länge von 1 bis 12 Minuten.
  - Er kopiert die Datei gestreamt nach `.private-046/media/rendered/jobs/<id>.mp4`.
  - In einer Transaktion legt er dann an: Artefakt (`unreviewed`), Video (`rendered`, unveröffentlicht) und einen bereits erledigten Auftrag mit eigenem Manifest `private_film_import_063`. Kein Queue-Worker greift diesen Auftrag je an.
  - Ein zweiter Lauf mit demselben Film und Projekt ändert nichts.
- Die Variante wählt `BDA_FILM_063_VARIANT` (Standard `v2g`).
- `db`, `web`, `cloudflared` und die Worker werden nicht neu gestartet. Damit der Player den neuen Videotyp zeigt, muss `web` einmal mit dem neuen Stand gebaut werden, wie bei 047.
- Keine Veröffentlichung, kein öffentlicher Link.

## Regel: letzte 3 Sekunden fremder Clips gesperrt (DEC-075)

- Der v2g-Shotplan [`hurricanes-9min-v2g-shots.json`](hurricanes-9min-v2g-shots.json) enthält `tailGuard: 3`. Kein Shot darf samt seiner ausgehenden Blende in die letzten 3 s seines Clips reichen, denn dort kann ein fremdes Logo stehen. Ausgenommen sind die eigenen Brand-Clips.
- `build-scene-063.mjs` bricht mit `063 SCENE NO-GO: sources too short (last 3 s of each clip excluded)` ab, wenn ein Shot dagegen verstößt. Der Test `check-film-063-scene.test.mjs` prüft dieselbe Regel.
- Änderungen gegenüber V2: GPM statt CIRA in Kapitel 1, El-Niño-Karten getauscht in Kapitel 4, Perpetual Ocean 2 statt NOAA-Wellen am Ende von Kapitel 2.
- Mit der gemessenen Kore-Sprachspur (10.12.2026, DEC-080) ist der Plan nachjustiert; siehe unten.

## Neuer VPS: Film v2g fortsetzen (DEC-079)

Nach dem Umzug (DEC-077) fehlen auf dem neuen Server alle privaten Dateien. So geht es weiter, jeder Schritt mit Freigabe:

1. `git pull` auf `main`, dann beide privaten Images bauen (`pilotv2tts`, `pilot046ffmpeg`, wie bisher mit `git archive HEAD | docker build …`).
2. `bash scripts/restore-film-063.sh --check`, danach `BDA_FILM_063_RESTORE=TRUE bash scripts/restore-film-063.sh --restore`. Das Skript legt `.private-046/` an (0700), kopiert die Brand-Clips aus Git, lädt alle Quellen mit festem SHA-256 (rund 1,3 GB) und erzeugt den Helene-Proxy. Nach einem Abbruch setzt derselbe Befehl fort.
3. Neuen Gemini-Key erzeugen (den alten widerrufen) und selbst in `.private-046/secrets/.env.gemini` eintragen (`GEMINI_API_KEY=…`, Rechte 0600, Ordner `secrets` 0700). Claude öffnet die Datei nie.
4. `BDA_GEMINI_FETCH=TRUE BDA_GEMINI_VOICE=Kore bash scripts/run-gemini-063.sh --all`. Bei HTTP 429 (Tageslimit) am nächsten Tag nach 09:00 MEZ denselben Befehl wiederholen; er holt nur die fehlenden Sätze.
5. `--tts` (v2g), Zeitachse an die Cloud-Session; dann Szene, `--film`.

## v2g-Szene aus der gemessenen Kore-Sprachspur (DEC-080, 10.12.2026)

- Zeitachse: [`hurricanes-9min-v2g.narration-timing.json`](hurricanes-9min-v2g.narration-timing.json), gemessen auf dem neuen VPS (`--tts`, Variante v2g): 1121 Wörter, 532,95 s Sprache, Ø 2,1 Wörter/s, 18122 Frames = **10,07 min**. Gleiches Skript V2 wie die Kokoro-Fassung (gleicher `scriptSha256`).
- Szene: [`hurricanes-9min-v2g.scene.json`](hurricanes-9min-v2g.scene.json), 9 Szenen, 59 Shots, bitgleich aus Shotplan + Zeitachse reproduzierbar.
- Kore spricht langsamer als af_heart. Vier Shots reichten deshalb in die gesperrten letzten 3 s ihres Clips, drei Ausschnitte überschnitten sich. Nachjustiert:
  - Polo GPM: Ausschnitte neu verteilt (Kapitel 1: 17 s und 30 s; Kapitel 4: 67 s, 81 s und als Atempause 96 s statt ISS).
  - Kapitel 5, Absatz p31: Satellit (Helene, TROPICS) für die ersten drei Sätze, Hurricane Hunter (Helene 2024) für die Orion-Flüge, dann Milton 2024 (GPM) mit der Infobox „196 Missionen“.
  - Kapitel 5, Sturmbahnen ab 22 s statt 20 s.
  - Kapitel 6, Absatz p41: Meeresspiegelkarte (60 %), danach SWOT (40 %), der Satellit misst die Meereshöhe.
  - Kapitel 7: ISS-Clip ab 15 s.
- Auf dem VPS: die unversionierte Kopie der Zeitachse vor dem `git pull` entfernen, dann `BDA_FILM_063_VARIANT=v2g bash scripts/run-film-063.sh --check`. Der Check vergleicht die gemessene Zeitachse Frame für Frame mit der eingecheckten.
