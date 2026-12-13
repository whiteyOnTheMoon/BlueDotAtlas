# Abschnittsweise Vertonung (Roadmap 126)

Stand: 13.12.2026 · DEC-146 · Issue [#150](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/150) · Code: `@bluedotatlas/core/narration-audio` (`narration-audio-126-v1`), `apps/web/src/lib/narration-api.ts`, Migration `0023_narration_audio_126`, Panel „Narration“ in Wizard-Schritt 6

## Modell

- **NarrationAudio** (`narration_audio`) ist das Audio eines Erzählsegments. Es wird einmal pro Projekt und Cache-Schlüssel gespeichert und ist append-only.
  - Der Schlüssel ist ein SHA-256 über Provider, Modell, Stimme, Sprache, Tempo, Sprechanweisung und den gesprochenen Text nach den Ausspracheregeln (125).
- **AudioJob / Take** (`narration_takes`) ist ein Vertonungslauf einer freigegebenen Skriptversion mit einer Stimmeinstellung.
  - Gespeichert werden Preset, Stimme, Sprache, Tempo, Anweisung, die Version der Ausspracheregeln, Status (`running`, `succeeded`, `failed`), Zähler (neu, wiederverwendet, fehlgeschlagen), Kostenschätzung und tatsächliche Kosten.
  - Pro Projekt läuft höchstens ein Take (eindeutiger Teilindex).
- **Take-Segmente** (`narration_take_segments`) enthalten für jedes Segment in Erzählreihenfolge den Text, den gesprochenen Text, den Schlüssel, den Status (`pending`, `reused`, `generated`, `failed`) und das verwendete Audio.

## Ablauf

1. `POST …/voice/narration` mit `{presetId, voiceId, language, speed, style?, approvedMaxEur?}` plant den Take. Voraussetzung ist ein freigegebenes Skript (120), sonst 409.
   - Segmente, deren Schlüssel schon Audio hat, werden sofort als **reused** markiert. Nur der Rest wird geschätzt und erzeugt.
   - Budget (Policy 016): Ab 1 € geschätzt braucht der Take `approvedMaxEur` (die UI bietet „Approve up to … EUR and start“). Die Schätzung plus die Ausgaben des Monats dürfen den gemeinsamen 25-€-Topf nicht übersteigen (402).
2. `POST …/voice/narration/takes/<id>/run` spricht bis zu 4 ausstehende Segmente. Jeder Aufruf geht über `runTts` mit Budgetprüfung und wird in `tts_generations` protokolliert (`purpose = 'narration'`).
   - Die UI wiederholt den Schritt, bis der Take fertig ist. Ein Neustart des Servers verliert nichts.
   - Ein Fehler stoppt den Take (`failed`, mit Fehlercode am Segment). „Resume take“ setzt ihn fort.
   - Hat sich das Skript inzwischen geändert, endet der Take mit 409 `script_changed`.
3. Ein fertiger Take wird als Sprecharbeit am Skript registriert (120, `kind: voice`, `refId: take-<id>`). Ändert sich der Text einer Szene, steht der Take auf **recheck** mit Grund. Ein neuer Take erzeugt dann nur die geänderten Segmente.

`GET …/voice/narration` liefert den Skriptstatus, die letzten Takes mit Status (current oder recheck) und den neuesten Take mit Segmenten. `GET …/voice/narration/audio/<audioId>` liefert das WAV (nur für Admins, `private, no-store`).

## Nachweis

- `packages/core/tests/narration-audio-126.test.mjs`:
  - **Abnahme:** Die Änderung einer Szene ändert nur deren Schlüssel.
  - Stimme, Tempo, Anweisung und Modell ändern alle Schlüssel. Eine Ausspracheregel ändert nur Szenen, die den Begriff enthalten.
- `packages/db/tests/narration-126.integration.test.ts`: Wiederverwendung über Takes, nur ein laufender Take, sofort fertiger Take, Fehler und Fortsetzen, Audio nur im eigenen Projekt, append-only.
- `scripts/check-narration-126.mjs` (Produktions-Build, lokaler Gemini-Ersatz):
  - Take 1 in der UI erzeugt alle 6 Segmente.
  - Nach Änderung von Szene 4 und erneuter Freigabe erzeugt Take 2 **genau 1 Segment** mit einem einzigen Provider-Aufruf und verwendet die übrigen 5 wieder (dasselbe Audio, keine Kopie).
  - Take 1 steht auf recheck, Take 2 auf current. Das wiederverwendete Audio ist abspielbar.
  - 390 px, axe 0 ernste Befunde; Guards greifen.

## Grenzen

- Die Schritte laufen über Anfragen aus dem Studio, nicht im Worker. Bei Gemini dauert ein Schritt mit 4 Segmenten etwa 20–40 s. Ein Worker-Job kann das später übernehmen, ohne das Datenmodell zu ändern.
- Es wurde kein echter TTS-Aufruf gemacht.
- Audio-QA (127), Timestamps (128) und Freigabe der Vertonung (129) folgen.
