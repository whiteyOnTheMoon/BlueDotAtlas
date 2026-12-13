# Audio-QA der Vertonung (Roadmap 127)

Stand: 13.12.2026 · DEC-147 · Issue [#151](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/151) · Code: `@bluedotatlas/core/audio-qa` (`audio-qa-127-v1`), Migration `0024_audio_qa_127`, Anzeige im Panel „Narration“ (Schritt 6)

## Prüfungen pro Segment

| Prüfung | Grenze | Schwere |
| --- | --- | --- |
| Lautheit (ITU-R BS.1770: K-Gewichtung, 400-ms-Blöcke, absolutes Gate −70 LUFS, relatives Gate −10 LU) | unter −30 oder über −8 LUFS | Problem |
| Abweichung vom Median des Takes | mehr als 4 LU | Warnung |
| Stille (nichts über dem Gate) | – | Problem |
| Clipping (≥ 3 Samples in Folge bei ±32 700) | jedes Ereignis | Problem |
| Klicks/Aussetzer (Sprung > 35 % Vollaussteuerung in leiser Umgebung) | 1–2 Warnung, ab 3 Problem | Warnung/Problem |
| Pause im Segment (10-ms-RMS unter −50 dBFS) | länger als 1,5 s | Problem |
| Stille am Anfang oder Ende | länger als 1,0 s | Warnung |
| Sample-Rate weicht vom Take ab | – | Problem |
| Sprechtempo (Wörter pro Sekunde bei Tempo 1) | unter 1,2 oder über 4,2 | Warnung (fehlende oder zusätzliche Wörter) |

**Normalisierung:**

- Jedes Segment erhält eine Verstärkung (`gainDb`) auf das Ziel von **−16 LUFS** (gesprochenes Wort beim Streaming).
- Die Verstärkung ist so begrenzt, dass der Spitzenpegel unter **−1 dBFS** bleibt.
- Der Renderer wendet sie an. Das gespeicherte Audio bleibt unverändert (append-only).

## Ablauf

- Nach jedem fertigen Take läuft die QA automatisch. Das gilt auch für einen Take, der vollständig aus wiederverwendetem Audio besteht.
- Der Report wird append-only in `audio_qa_reports` gespeichert. Es gilt der neueste Report des Takes.
- „Check audio again“ (`POST …/voice/narration/takes/<id>/qa`) erstellt einen neuen Report.
- `GET …/voice/narration` liefert den Take mit `qa`.
- **Vor dem Render:**
  - Segmente mit Problem werden am Segment markiert (`data-qa="issue"`, mit Befund).
  - Der Take zeigt „Flagged segments must be fixed before render“.
  - Die Vertonungsfreigabe (129) verweigert einen Take mit Problemen.
  - Behoben wird ein Problem über neuen Text, eine andere Stimme oder ein anderes Tempo. Der nächste Take erzeugt dann nur dieses Segment neu (126).

## Nachweis

- `packages/core/tests/audio-qa-127.test.mjs`:
  - Die BS.1770-Referenz stimmt: Ein 1-kHz-Sinus mit −23 dBFS RMS ergibt −23 LUFS (Abweichung unter 0,1).
  - Ein sauberer Take hat keine Probleme; die Verstärkung hält Ziel und Spitzenpegel ein.
  - **Abnahme:** Übersteuerte, knackende, zu leise, stille, zu lange pausierende Segmente und solche mit falscher Sample-Rate werden als Problem markiert. Randstille und Tempo bleiben Warnungen.
- `packages/db/tests/audio-qa-127.integration.test.ts`: Reports pro Take, der neueste gilt, nur im eigenen Projekt, append-only.
- `scripts/check-audio-qa-127.mjs` (Produktions-Build, lokaler Gemini-Ersatz, der einen Satz übersteuert liefert):
  - **Abnahme:** Genau das übersteuerte Segment ist in API und UI als Problem markiert. Die anderen 5 sind sauber und auf −16 LUFS unter −1 dBFS normalisiert.
  - Eine erneute Prüfung speichert einen zweiten Report.
  - Nach dem Umschreiben des Satzes wird nur dieses Segment neu erzeugt, und der Report hat 0 Probleme.
  - 1280 und 390 px ohne horizontales Scrollen; axe 0 ernste Befunde.

## Grenzen

- Der Spitzenpegel ist ein Sample-Peak, kein True-Peak (kein Oversampling). Die Reserve von −1 dBFS deckt das für Sprache ab.
- Klick-Erkennung und Tempo sind Heuristiken. Die Grenzwerte werden an echten Gemini-Takes nachjustiert, sobald Preis und Schlüssel freigegeben sind.
