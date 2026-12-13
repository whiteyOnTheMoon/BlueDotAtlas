# TTS-Provider und Stimmrechte (Roadmap 122)

Stand: 13.12.2026 · DEC-142 · Issue [#146](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/146) · Code: `@bluedotatlas/providers/tts`

## Entscheidung

| Rolle | Provider | Begründung |
| --- | --- | --- |
| **Hauptprovider (online, Voice Studio)** | **Gemini 2.5 Flash TTS** (`gemini-2.5-flash-preview-tts`, vorgefertigte Stimmen) | Die Stimme Kore ist in der 063-Abnahme bestanden (DEC-073). Der bezahlte Zugang ist vom Betreiber freigegeben (DEC-075). Natürliche Sprache mit Stilanweisung, sehr niedrige Kosten. Schlüssel und Abrechnung sind dieselben wie beim Textmodell (113). |
| **Kostenloser Ersatz (offline)** | **Kokoro-82M v1.0** über kokoro-onnx | Apache-2.0, lokal, ohne Konto und ohne Kosten. Bewährt in 042 und 063 v2 (`af_heart`, `bm_george`). Läuft im CI- bzw. Render-Container, nicht in der Web-App. |
| Test | `fixture` (synthetisches Testsignal) | Nur für Tests und E2E-Checks, ausdrücklich keine Stimme |

## Vergleich

| Kriterium | Gemini 2.5 Flash TTS | Kokoro-82M (lokal) | Piper (lokal) | ElevenLabs | Google Cloud TTS | OpenAI TTS |
| --- | --- | --- | --- | --- | --- | --- |
| Natürlichkeit (eigener Höreindruck) | hoch, steuerbarer Ton; Kore in 063 abgenommen | gut, etwas gleichförmig (063 v2: „langsam einverstanden“) | nicht gehört | nicht gehört | nicht gehört | nicht gehört |
| Sprachen | viele; Projekt nutzt Englisch | Englisch (US/UK) u. a. | stimmenabhängig | viele | viele | viele |
| Kosten | ca. 10 USD pro 1 Mio. Audio-Tokens, 25 Tokens/s → ca. 0,015 USD/min, **10-min-Film ≈ 0,15 USD** (Preis vom 04.12.2026, vor Nutzung neu eintragen) | 0 € | 0 € | Abo ab ca. 6 USD/Monat | eigenes Cloud-Billing | – |
| Latenz / Ausgabe | Datei: PCM 24 kHz mono als base64 pro Anfrage; kein Streaming nötig, Batch je Segment | Datei, lokal, CPU | Datei | Streaming und Datei | Datei | Streaming und Datei |
| Sprechtempo | keine Rate-Einstellung, nur über die Stilanweisung | Parameter `speed` | Parameter | Parameter | SSML | Parameter |
| Aussprachehilfen | über den Text (Schreibweise) und die Anweisung | Phoneme (espeak-ng) | Phoneme | Wörterbücher | SSML `phoneme` | eingeschränkt |
| Wort-Zeitmarken | nein → eigenes Alignment (128) | nein | nein | ja | ja (Timepoints) | nein |
| Kommerzielle Nutzung | nach Gemini API Terms; Google beansprucht kein Eigentum an der Ausgabe; produktiv nur bezahlter Zugang (Free-Tier-Daten dürfen genutzt werden, EWR/UK/CH-Apps nur bezahlt) | Apache-2.0, erlaubt | Engine GPL-3.0, Stimmenrechte teils unklar | nur bezahlte Pläne; **Konto ab 18 Jahren**, daher für dieses Projektkonto ausgeschlossen (042) | erlaubt, eigenes Billing | Legacy-Endpunkt endet am 06.01.2027 |
| Status | **gewählt** | **Ersatz** | nicht gewählt | nicht nutzbar | nicht gewählt (zweites Billing ohne Mehrwert) | nicht gewählt |

**Prüfvorbehalt:** `ai.google.dev` (Preise und Bedingungen) ist aus der Build-Sandbox nicht erreichbar. Bedingungen und Preis muss der Betreiber vor dem ersten produktiven Lauf auf der offiziellen Seite prüfen und eintragen (`BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS`). Ohne Preis findet kein Aufruf statt. Der Stimmkatalog trägt diesen Vorbehalt in `license.checkedAt`.

## Schnittstelle

`TtsAdapter` (`packages/providers/src/tts/types.ts`):

| Feld | Bedeutung |
| --- | --- |
| `provider`, `model` | Kennung |
| `voices` | nur die freigegebenen Stimmen mit Rechtezusammenfassung, Geschlecht, Charakter und `online` |
| `supports` | `nativeSpeed`, `style`, `wordTimestamps`; danach richten sich 124/125/128 |
| `costUsd(seconds)` | Kosten vor und nach einem Lauf |
| `synthesize({ text, voiceId, language, speed, style })` | liefert `{ pcm (16 bit mono), sampleRate, durationSeconds, modelVersion, spokenText, costUsd }` |

Die Fehler sind typisiert (`TtsError`, 14 Codes, feste Meldungen ohne Schlüssel oder Text).

- `pcmToWav` und `parseWav` erzeugen und lesen PCM16-WAV ohne Plattformabhängigkeit.
- Konfiguration über `ttsAdapterFromEnv`: `BDA_TTS_PROVIDER` (`off` als Standard, `gemini` oder `fixture`), `BDA_TTS_MODEL`, `BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS` (Pflicht), `GEMINI_API_KEY` (dieselbe private Datei wie 113) und `BDA_TTS_API_BASE` (nur der offizielle Endpunkt oder ein lokaler Testserver).
- Kosten zählen in denselben Monatstopf von 25 € wie die Textgenerierung (Richtlinie 016). Die Erfassung je Lauf folgt in 126.

Kokoro bleibt das bewährte Offline-Skript (042/063, `scripts/generate-tts-*.py`). Ein Adapter dafür in der Web-App ist nicht vorgesehen, weil Modell und Python-Laufzeit nicht in den Web-Container gehören.

## Nachweis

`packages/providers/tests/tts-122.test.mjs`:

- Konfiguration: aus ohne Angaben, ohne Schlüssel oder Preis kein Aufruf, fremder Endpunkt abgewiesen.
- Kostenrechnung: 1 min = 0,015 USD bei 10 USD pro Mio.
- Rechtefelder aller Stimmen vorhanden.
- Gemini-Adapter gegen einen lokalen Ersatzserver: Stimme und Anweisung werden gesendet, PCM und Kosten kommen zurück, Fehler werden gemappt.
- WAV-Hin- und Rückweg.

Ein echter Aufruf fand nicht statt.
