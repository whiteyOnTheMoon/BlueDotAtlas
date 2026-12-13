# Stimmprobe in Voice Studio (Roadmap 124)

Stand: 13.12.2026 · DEC-144 · Issue [#148](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/148) · Code: `@bluedotatlas/core/voice-preview` (`voice-preview-124-v1`), `runTts` in `@bluedotatlas/providers/tts`, Migration `0021_voice_previews_124`, UI Wizard-Schritt 6 (`voice-studio.tsx`)

## Ablauf

1. Eine Probe gibt es erst, wenn das Skript freigegeben ist (120). Vorher antwortet die API mit 409 `script_not_approved`, und „Listen“ ist gesperrt.
2. Gesprochen wird der Anfang der ersten Szene: ganze Segmente, höchstens 320 Zeichen, nach Möglichkeit am Satzende abgeschnitten.
3. Der Redakteur wählt:
   - ein Preset (123);
   - eine der Stimmen dieses Presets;
   - eine Sprache aus den Sprachen der Stimme;
   - das Tempo von 0,8 bis 1,2 in Schritten von 0,05;
   - bei Providern mit Stilsteuerung die Sprechanweisung (höchstens 240 Zeichen).
4. **Cache:** Der Schlüssel ist ein SHA-256 über Provider, Modell, Stimme, Sprache, Tempo, Anweisung und Text. Gleiche Einstellungen liefern die gespeicherte Probe (200, `cached: true`) ohne Provider-Aufruf und ohne Kosten. Neue Einstellungen erzeugen eine neue Probe (201). Ohne Stilsteuerung zählt die Anweisung nicht zum Schlüssel.
5. **Kosten:** Jeder TTS-Aufruf wird in `tts_generations` protokolliert, auch fehlgeschlagene. Erfasst werden Stimme, Einstellungen, Text, Audiolänge sowie geschätzte und tatsächliche Kosten. Die Tabelle ist append-only.
   - Die Monatssumme aus `llm_generations` und `tts_generations` ist **ein** Topf von 25 € (Policy 016). Die LLM- und die TTS-Budgetprüfung sehen beide Ausgaben.
   - Ab 1 € geschätzt braucht ein Auftrag eine ausdrückliche Freigabe. Ohne sie gibt es keinen Aufruf (402).
6. Die Probe wird als PCM16-WAV in `voice_previews` gespeichert (höchstens 60 s). Sie ist nur für Admins über `GET …/voice/previews/<id>/audio` abrufbar, gilt als PRIVATE_INTERNAL_TEST_ONLY und wird nie veröffentlicht. Proben älterer Skriptversionen bleiben hörbar und sind als „older script“ markiert.

## API

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/v1/projects/<id>/voice/previews` | Provider-Status, verfügbare und ausgeblendete Presets (mit Sprachen), Ausschnitt des freigegebenen Skripts, Proben im Cache |
| POST | `/api/v1/projects/<id>/voice/previews` | `{presetId, voiceId, language, speed, style?}` erzeugt eine Probe oder liefert sie aus dem Cache |
| GET | `/api/v1/projects/<id>/voice/previews/<previewId>/audio` | WAV (`audio/wav`, `private, no-store`) |

Fehlercodes:

- 400: ungültige Eingabe, Stimme gehört nicht zum Preset, Stimme spricht die Sprache nicht.
- 409:
  - `script_not_approved`, `no_script`, `preset_unavailable`;
  - `tts_disabled` und `tts_not_configured`.
- 402: `tts_approval_required`, `tts_budget_exceeded`.
- 502: Fehler beim Provider.

## Nachweis

- `packages/providers/tests/voice-preview-124.test.mjs`: Ausschnitt, Einstellungen, Cache-Schlüssel, Budget und Freigabe, Wiederholung bei Fehlern.
- `packages/db/tests/voice-previews-124.integration.test.ts`: gemeinsamer Topf, append-only, Cache pro Schlüssel, Audio nur im eigenen Projekt.
- `scripts/check-voice-preview-124.mjs` (Produktions-Build, lokaler Gemini-Ersatz ohne Kosten):
  - **Abnahme:** Alle 12 wählbaren Stimmen der 4 Presets werden in Schritt 6 abgespielt (WAV, Länge stimmt, Stimme kommt beim Provider an).
  - Cache-Treffer ohne Provider-Aufruf; neues Tempo und neue Anweisung ergeben neue Proben.
  - 1280 und 390 px ohne horizontales Scrollen; axe 0 ernste Befunde.
  - Guards greifen: 400/401/403/404/405/409.

## Grenzen

- Es wurde kein echter TTS-Aufruf gemacht. Preis und Schlüssel setzt der Betreiber nach Freigabe. Erst dann sind die Stimmen tatsächlich hörbar.
- Alle Stimmen sprechen derzeit nur `en`; die Sprachwahl zeigt, was die Stimme kann.
- Gelöscht wird nichts automatisch. Proben sind klein (wenige Sekunden).
