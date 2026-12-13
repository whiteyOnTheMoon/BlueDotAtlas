# Shot-Planner mit Rhythmusregeln (052)

**Roadmap:** 052 · **Issue:** #76 · **Entscheidung:** DEC-090

Der Shot-Planner leitet aus der Sprach-Timeline (Absätze, Satzpausen) und einem Medienkatalog eine Einstellungsfolge ab. Danach misst er, wie abwechslungsreich sie ist: Einstellungsgröße, Kamerabewegung, Motivwiederholung. Er ist eine reine Funktion ohne Medienzugriff (`packages/video/scene-director/shot-planner.mjs`). Er erzeugt einen Shotplan im 063-Format, den `build-scene-063.mjs` zum Szenendokument baut und der Linter 059 prüft.

## Ablauf

1. **Schnittpunkte:**
   - Jeder Absatz wird an seinen Satzpausen in Einstellungen von 3–12 s zerlegt, möglichst nahe an 7 s (dynamische Programmierung über die Pausen).
   - Geschnitten wird 0,4 s vor dem nächsten Absatz.
   - Am Kapitelende folgt eine Atempause.
2. **Motive:** Aus dem Absatztext kommen Motive über die Schlüsselwörter des Katalogs, zum Beispiel „Polo“ → `polo`, „warm“ → `ocean-heat`. Ein Storyboard kann Motive und Infografiken je Absatz vorgeben.
3. **Clipwahl** für jede Einstellung, nach Punkten:
   - Das Motiv zählt am meisten.
   - Abzüge gibt es für denselben Clip wie direkt davor, einen Clip aus den letzten drei Einstellungen, gleiche Einstellungsgröße und gleiches Hauptmotiv.
   - Nur freie Abschnitte kommen in Frage: Einstieg ≥ 3 s bzw. `usableFrom`, nie in den letzten 3 s eines Clips, 1 s Reserve für die Überblendung, kein Abschnitt doppelt.
4. **Begründung:** Jede Einstellung trägt `reason`, zum Beispiel „motif polo+intensification“ oder „no other clip for wind; context footage“. Derselbe Clip direkt hintereinander ist nur erlaubt, wenn kein anderer freier Clip das Motiv zeigt. Dann steht das in `justification`. Ein dritter Shot desselben Clips in Folge wird nie geplant.
5. **Kamerabewegung:** Die Bewegung rotiert (`push_in`, `pan_right`, `pull_out`, `pan_left`), nie zweimal gleich. Karten wechseln zwischen `push_in` und stillstehend.
6. **Atempausen:** Bevorzugt werden weite, unbenutzte Clips. Nie derselbe Clip wie direkt davor, und kein Clip wird mehrfach als Atempause verwendet, solange es Alternativen gibt.

## Rhythmusbericht

`rhythmReport(shots)` funktioniert für geplante und handgemachte Shotlisten.

| Code | Schwere | Prüft |
| --- | --- | --- |
| `BROLL_LOOP` | **Blocker** | derselbe Clip mehrmals hintereinander ohne `justification` |
| `SEGMENT_REUSED` | **Blocker** | derselbe Abschnitt eines Clips zweimal |
| `MOTIF_LOOP` | Warnung | mehr als 3 Footage-Shots mit gleichem Hauptmotiv in Folge ohne Begründung |
| `SIZE_MONOTONE` | Warnung | Einstellungsgröße wechselt an weniger als 40 % der Schnitte |
| `MOTION_MONOTONE` | Warnung | Kamerabewegung wechselt an weniger als 60 % der Schnitte |

Kennzahlen:
- Shots, Footage-Shots, verschiedene Clips;
- Größen- und Bewegungswechselrate;
- längste Folge gleicher Clip / gleiches Motiv;
- begründete Shots.

## Aufruf

```bash
pnpm --filter @bluedotatlas/core build
```

```bash
node scripts/plan-shots-052.mjs docs/film/hurricanes-9min-v2g.narration-timing.json docs/film/hurricanes-media-catalog-052.json /tmp/auto-052-shots.json --storyboard docs/film/hurricanes-9min-v2g-shots.json
```

```bash
node scripts/build-scene-063.mjs docs/film/hurricanes-9min-v2g.narration-timing.json /tmp/auto-052.scene.json /tmp/auto-052-shots.json
```

```bash
node scripts/scene-lint-059.mjs /tmp/auto-052.scene.json --timing docs/film/hurricanes-9min-v2g.narration-timing.json
```

`--storyboard` übernimmt aus einem handgemachten 063-Plan nur die Kapitel-Beats und die Infografik-Absätze. Den Katalog des Hurrikanfilms enthält `docs/film/hurricanes-media-catalog-052.json`:
- nur Metadaten (Einstellungsgröße, Motive, Ausschlüsse mit Grund);
- Clip-Längen aus `SOURCE_SECONDS`.

## Nachweis am Hurrikanfilm (Gemini-Timeline v2g)

| | Handplan v2g (abgenommen) | Planner 052 |
| --- | --- | --- |
| Shots / verschiedene Clips | 57 / 24 | 91 / 22 |
| Größenwechsel / Bewegungswechsel | 68 % / 58 % | 86 % / 100 % |
| Gleicher Clip direkt hintereinander | 3× ohne Begründung (Polo GPM, SST 23 J., Perpetual Ocean) | 2× mit Begründung („only free clip showing wind“), nie 3× |
| Rhythmusbericht | 3 × `BROLL_LOOP`, `MOTION_MONOTONE` | keine Befunde |
| Linter 059 | 0 Blocker, 61 Warnungen | 0 Blocker, 27 Warnungen (davon 3 lange Kapitel ohne Atempause) |

Die Szene des Planners ist gültig (049). Kein Clip ragt in die letzten 3 s, kein Abschnitt wird doppelt verwendet. Geprüft wird das in `packages/video/scene-director/shot-planner.test.mjs`.

## Grenzen

- Die Motive kommen aus Schlüsselwörtern. Der Planner versteht den Text nicht, und „Kontext-Footage“ ist eine Notlösung, die im Review sichtbar ist.
- Der Plan ist ein **Vorschlag**: Er ersetzt weder Kontaktbogen noch Abnahme.
- Der abgenommene Hurrikanfilm bleibt der Handplan. Gerendert wird der Planner-Plan erst nach Freigabe.
- Die Medienwahl aus Suchergebnissen ist 054, die Fallback-Hierarchie der Szenentypen ist 051.
