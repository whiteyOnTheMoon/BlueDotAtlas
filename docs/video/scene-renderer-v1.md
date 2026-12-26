# Scene-Director-Renderer V1

**BlueDotAtlas · Roadmap 057 ([Issue #81](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/81)), mit Teilen von 055 (animierte Infografik) und 058 (Textgrafiken) · Stand 25.11.2026**

Der Renderer erzeugt einen Film direkt aus einem gültigen [Szenendokument V1](../../packages/core/scene-schema/v1/README.md) und setzt die [Story-Regeln (050)](scene-director-rules.md) technisch um. Er löst den fest verdrahteten 9-Shot-Plan des 046-FFmpeg/SVG-Piloten ab und übernimmt dessen bewährte Bauweise: nacheinander, ein Thread, wenig RAM, exakte Zeitstempel.

## Ablauf

1. **Validieren** mit `validateSceneDocument` (049); Shots bekommen absolute Startframes.
2. **Ein Zwischenvideo pro Shot** (verlustfrei, `qp 0`), Länge `Shotdauer + Übergangslänge des nächsten Shots` (Tail):
   - **Video-Shots** (`footage_*`, `breathing_video`, `map` mit Video): Seek auf `assetInFrame`, Umrechnung auf 30 fps, Füllen auf 1920×1080.
   - **Kamera:** `push_in`, `pull_out`, `pan_left`, `pan_right`, `ken_burns` über `zoompan` mit 2-fach Oversampling (glatt, ohne Ruckeln) und Cosinus-Easing. Brand-Clips bleiben unverändert.
   - **`infographic` mit `diagram_build` (055):** animierte Balken für die `DataRef`s, die in den Overlays des Shots referenziert sind. Jede Zahl stammt aus einer belegten Quelle; die Balken wachsen mit Ease-out in 60 % der Shotdauer.
   - **Overlays (058):**
     - Arten: `info_box` (unten links, 40 px), `lower_third`, `source_credit` (unten rechts, 28 px), `title` (Bildmitte, 76 px).
     - Gezeichnet als SVG und mit Alpha-Fade (bis 10 Frames) weich ein- und ausgeblendet.
     - Sichtbar nur in ihrem Frame-Fenster.
3. **Exakte Teile**, die den Film lückenlos genau einmal abdecken:
   - **Body:** Shot ohne seinen Übergangsanfang.
   - **Blend:** Tail des vorigen Shots plus Anfang des nächsten Shots. Der `crossfade` ist linear; `dip_to_black` bzw. `dip_to_white` blendet in der ersten Hälfte aus und in der zweiten Hälfte ein. Gerechnet wird in RGB (`gbrp`), damit Schwarz wirklich schwarz bleibt. Die Position im Übergang wird aus dem Zeitstempel berechnet (`round(T*30)`) und auf 0–1 begrenzt. Der Frame-Zähler `N` wird bewusst nicht verwendet: FFmpeg 6.1 zählt ihn ab 1, dadurch lag der letzte Übergangsframe bei 108 % und die 8-Bit-Farbwerte liefen über – ein sichtbarer Störframe pro Übergang (gefunden im V2-Hurrikanfilm, 07.12.2026; Renderer-Version `scene-v1.2-blend-index`, alte Blend-Teile werden nicht wiederverwendet).
4. **Zusammenfügen per Copy-Concat** mit exakten Zeitstempeln (`JOIN_TIMESTAMPS046`, sicher für FFmpeg 5.1). Das Ausgabeprofil verzichtet bewusst auf B-Frames (`-bf 0`), weil PTS = DTS = Framenummer gilt.
5. **Ein Tonmix:** Sprachspur (0,78) plus Ton des Brand-Intros, im letzten 9-Frame-Teil des Intros ausgeblendet, `amix normalize=0`, AAC 48 kHz Stereo. Das Musikbett folgt später.
6. **Prüfungen:**
   - 1920×1080, exakte Frameanzahl, `30/1`.
   - Die Tonspur deckt den ganzen Film ab.
   - Volldecode ohne Fehlermeldung.
   - Receipt mit SHA-256; `publicationAuthorized: false`.

## Streaming und Wiederaufnahme (062)

Für lange Filme (8–10 Minuten, Roadmap 061) rendert der Renderer gestreamt und kann nach einem Abbruch fortsetzen.

- **Begrenzter Plattenplatz:**
  - Ein verlustfreies Shot-Zwischenvideo braucht 24–33 MiB pro Sekunde, bei 9 Minuten wären das rund 15 GB.
  - Deshalb rendert der Renderer Shot für Shot und löscht jedes Zwischenvideo, sobald seine Teile (Body und ausgehende Blende) fertig sind.
  - Auf der Platte liegen höchstens **zwei** Zwischenvideos gleichzeitig, dazu die fertigen Teile im Auslieferungsprofil.
- **Wiederaufnahme:**
  - Fertige Teile liegen in `<out>/.work-scene-v1/` und werden atomar geschrieben: erst als `.tmp`, dann Framezahl prüfen, dann umbenennen.
  - Ein erneuter Aufruf mit **denselben Eingaben** macht beim ersten fehlenden Teil weiter und rendert nur die dafür nötigen Shots neu.
  - Ein Fingerabdruck aus Szenendokument, Profil, Renderer-Version sowie Größe und Zeitstempel aller Eingabedateien verhindert, dass Teile einer anderen Fassung verwendet werden. Bei Abweichung wird abgebrochen und nichts gelöscht.
  - Der Arbeitsordner wird erst nach einem bestandenen Film entfernt.
- **Teile-Manifest (062-Abschluss, DEC-093):**
  - Jedes fertige Teil wird in `parts.json` mit Framezahl, Größe und SHA-256 eingetragen, unter dem Fingerabdruck des Renders.
  - Bei der Fortsetzung zählen nur Teile, deren Datei noch genau zum Eintrag passt.
  - Veränderte, abgeschnittene oder nicht eingetragene Teile werden gelöscht und neu gerendert.
  - Verlustfreie Shot-Zwischenvideos und `.tmp`-Dateien stehen in keinem Manifest. Nach einer Unterbrechung werden sie nie weiterverwendet.
- **Fehler und Wiederholung** (`scripts/render-recovery-062.mjs`):

  | Fehler | Erkennung | Wiederholung | Arbeitsordner |
  | --- | --- | --- | --- |
  | `source_missing` | `ENOENT`, „No such file“ | nein | bleibt |
  | `download_incomplete` | abgebrochener Download, Prüfsumme falsch | ja | bleibt |
  | `disk_full` | `ENOSPC`, „No space left on device“ | ja | Zwischenvideos weg, Teile bleiben |
  | `timeout` | `ETIMEDOUT` (Zeitlimit je FFmpeg-Schritt) | ja | bleibt |
  | `stopped` | Abbruch, Signal, Lease verloren | ja | bleibt |
  | `inputs_changed` | anderer Fingerabdruck | nein | bleibt (Diagnose) |
  | `qa_failed` | Framezahl, Streams, Volldekodierung | nein | bleibt (Diagnose) |

  - `runWithRecovery` wiederholt nur Wiederholbares, mit Pause 1 s, 2 s, … (höchstens 30 s), und wirft nie selbst.
  - Der VPS-Filmlauf (`render-film-063.mjs --render`) nutzt das mit höchstens 2 Versuchen.
  - **Film und Quittung entstehen erst nach den unabhängigen Prüfungen.** Ein Fehler hinterlässt nie einen als fertig markierten Film: Es gibt dann kein `scene-v1.mp4` und keine `.receipt.json`. Der Import (063) übernimmt nur Filme mit Quittung, passender SHA-256 und ffprobe-Prüfung; der Queue-Worker (046) prüft zusätzlich per Volldekodierung.
- **Speicher:** Die SHA-256 des fertigen Films wird gestreamt berechnet, weil ein 9-Minuten-Film größer sein kann als das Containerlimit.
- **Fortschritt:** `onProgress(fertig, gesamt)` liefert den Stand nach jedem Teil, für den späteren Worker bzw. Admin.
- **Nachweis** (synthetischer CI-Lauf):
  - Gezielter Abbruch nach Teil 5.
  - Mit geänderten Eingaben wird die Fortsetzung abgelehnt.
  - Die Fortsetzung übernimmt genau die 5 fertigen Teile und ist **bitgleich** zu einem Lauf ohne Abbruch.
  - Es liegen nie mehr als zwei Zwischenvideos gleichzeitig auf der Platte.
  - 062: Ein danach absichtlich verändertes Teil und ein nicht eingetragenes Teil werden verworfen. Ein „disk full“ im nächsten Versuch wird wiederholt; der zweite Versuch übernimmt die 7 geprüften Teile, und der Film ist trotzdem bitgleich.
  - Unit-Tests ohne FFmpeg: `scripts/check-render-recovery-062.test.mjs`.
  - Der Film ist bitgleich zur Fassung vor dem Umbau.

## Aufruf

```bash
node scripts/render-scene-v1.mjs --scene docs/pilot/60s-script-v2.scene.json \
  --assets <asset-map.json> --narration <60s.wav> --out <privater 0700-Ordner>
```

- **Asset-Zuordnung:** `asset-map.json` ordnet jede `assetId` ihrer privaten Datei zu (`{"ID": {"file": "/abs/pfad.mp4"}}`). Steht im Szenendokument ein SHA-256, prüft der Renderer ihn vor dem Rendern.
- **Optional (DEC-190):** `--grade` gibt den Dokumentar-Look (nicht auf Brand-Clips). `--music <wav>` legt einen Musikteppich unter die Stimme: Er setzt nach dem Intro ein, duckt unter der Narration und blendet vor dem Ende aus. Der Studio-Render (137) nutzt beides.
- **Ausgabe:** `scene-v1.mp4` und `scene-v1.mp4.receipt.json`. Es wird nichts überschrieben. Nach einem Abbruch denselben Befehl erneut ausführen, dann setzt er fort (062).

## Nachweise

- **Plan-Tests** (`scripts/check-scene-render-v1.test.mjs`, Teil von `pnpm test`): Skript V2 ergibt lückenlos 1800 Frames; die Tails entsprechen den Übergängen; die Brand-Übergänge haben 9 Frames; die Ausdrücke sind begrenzt; Overlay-Text wird escaped.
- **Synthetischer 1080p-Lauf** (`--synthetic`; CI auf Ubuntu **und** bookworm/FFmpeg 5.1). Ein 240-Frame-Film aus generierten Testbildern wird auf Pixelebene geprüft:
  - **Dip:** In der Mitte des Dip-to-Black ist das Bild schwarz.
  - **Infobox:** Sie dunkelt das darunterliegende Bild sichtbar ab.
  - **Push-in:** Er verschiebt eine Farbkante messbar.
  - **Infografik:** Der Balken wächst bis zum Ende.
  - **Ton:** AAC ist vorhanden.
- **Speicher:** Spitze ≈ 246 MiB pro Prozess bei 1080p mit 4K-Oversampling, also innerhalb des 512-MiB-Containerlimits auf dem VPS.

## Noch nicht enthalten

Musikbett (043-Ducking), Farbkorrektur-Angleichung (057, zweiter Teil), Karten aus Rohdaten (056), automatischer Regel-Linter (059) und die Integration in Queue und Worker für den Admin-Button.

## Fotos, kurze Clips und Textkarten (Renderer `scene-v1.3-stills`, 26.12.2026)

- **Fotos** (JPEG, PNG, WebP …) werden über die ganze Shot-Länge wiederholt. Vorher las der Renderer aus einem Foto nur ein einziges Bild, und der Film brach mit „expected N frames (source too short?) … 1 !== N“ ab (VPS-Render, Szene 6).
- **Clips, die kürzer sind als ihr Shot,** halten ihr letztes Bild (`tpad=stop_mode=clone`). Ein Startpunkt hinter dem Clipende wird auf 0,5 s vor dem Ende gesetzt. Kein Abbruch mehr, im Sinne von „Hinweise statt Blocker“.
- **Textkarten ohne Medium** werden einmal gezeichnet und wiederholt, nicht mehr Bild für Bild mit `rsvg-convert`. Vorher brauchte eine 30-Sekunden-Karte über 20 Minuten.
- **Selbsttest `--synthetic`:** deckt jetzt ein Foto (S3) und einen zu kurzen Clip (S5) ab. Alte Renderteile werden wegen der neuen Version nicht wiederverwendet.
