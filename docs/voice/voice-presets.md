# Stimmenkatalog und Presets (Roadmap 123)

Stand: 13.12.2026 · DEC-143 · Issue [#147](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/147) · Code: `@bluedotatlas/core/voice-presets` (`voice-presets-123-v1`), Stimmkatalog `@bluedotatlas/providers/tts` (122), API `GET /api/v1/voice-presets`

## Presets

| Preset | Charakter | Anweisung an den Provider | Tempo | Gemini-Stimmen (Vorrang) | Kokoro |
| --- | --- | --- | --- | --- | --- |
| Documentary – Female | warm, fesselnd, ruhige Spannung (wie 063) | „a warm, engaging documentary narrator, calm but with quiet suspense“ | 1,0 | **Kore**, Aoede, Sulafat | af_heart |
| Documentary – Male | ruhig, informativ | „a steady, engaging documentary narrator …“ | 1,0 | **Charon**, Orus, Iapetus | bm_george |
| Calm Narrator | weich, ohne Eile | „a calm, unhurried narrator with a soft, steady voice“ | 0,9 | **Achernar**, Sulafat, Iapetus | – (braucht Stilsteuerung) |
| Science Presenter | klar, präzise, freundlich | „a clear, knowledgeable science presenter, friendly and precise“ | 1,05 | **Sadaltager**, Charon, Kore | – (braucht Stilsteuerung) |

Die erste verfügbare Stimme ist die Vorgabe. Die übrigen sind Alternativen, zwischen denen in der Vorschau (124) gewechselt werden kann.

## Regeln

Ein Preset erscheint nur, wenn der konfigurierte Provider mindestens eine seiner Stimmen anbietet und diese Stimme:

- online nutzbar ist, also nicht der Offline-Ersatz Kokoro;
- eindeutige Bedingungen hat (`commercialUse` ist nicht `unclear`, Link auf die Bedingungen ist vorhanden).

Presets, die über ihre Sprechweise definiert sind (Calm Narrator, Science Presenter), brauchen außerdem einen Provider mit Stilsteuerung.

Alles andere wird **ausgeblendet** und mit Grund aufgeführt. Ist die Sprachsynthese aus oder fehlen Schlüssel oder Preis, sind alle Presets mit diesem Grund ausgeblendet. Die Test-Stimmen des `fixture`-Providers erscheinen nur, wenn dieser ausdrücklich konfiguriert ist.

`GET /api/v1/voice-presets` liefert `provider` (`id`, `model`, `status`), `available` (Preset, Anweisung, Tempo, Stimme mit Rechtezusammenfassung, Alternativen) und `hidden` (mit Grund).

## Nachweis

`packages/providers/tests/voice-presets-123.test.mjs`:

- **Abnahme:** Alle vier Presets verweisen bei Gemini auf Stimmen aus dem Katalog mit dokumentierten Bedingungen, und jede bevorzugte Stimme existiert im Katalog.
- Kokoro (offline) liefert in der Web-App kein Preset.
- Ohne Stilsteuerung werden Calm Narrator und Science Presenter ausgeblendet.
- Stimmen mit unklaren Bedingungen tragen nie ein Preset.

## Grenzen

- Die Stimmen Sulafat, Gacrux, Sadaltager und Achernar sind laut Provider vorhanden, aber noch nicht angehört. Die Vorschau (124) macht sie hörbar, bevor sie gewählt werden.
- Die Gemini-Bedingungen bestätigt der Betreiber (122).
