# Scene-Director-QA-Linter (059)

**Roadmap:** 059 · **Issue:** #83 · **Entscheidung:** DEC-089

Der Linter prüft ein Szenendokument V1 (049), bevor gerendert oder veröffentlicht wird. Er findet, was einen Film falsch aussehen lässt oder nicht veröffentlichbar macht:
- statische Szenenzeit;
- doppelte Asset-Abschnitte;
- fehlende Quellen und Lizenzen;
- absurde Dauern und leere Shots;
- zu viel Text.

Er ist eine reine Funktion ohne Netz und ohne Medienzugriff (`packages/video/qa/scene-lint.mjs`).

## Aufruf

```bash
pnpm --filter @bluedotatlas/core build
```

```bash
node scripts/scene-lint-059.mjs docs/film/hurricanes-9min-v2g.scene.json --timing docs/film/hurricanes-9min-v2g.narration-timing.json
```

| Option | Wirkung |
| --- | --- |
| `--timing <datei>` | Satzpausen aus der 063-Sprach-Timeline. Ein Schnitt an einer Satzpause (±12 Frames) gilt nicht als Schnitt mitten im Satz. |
| `--purpose publication` | Ungeklärte Rechte (`rightsStatus` ≠ `cleared`) werden zum Blocker. Standard ist `private_test`, dort sind sie eine Warnung. |
| `--json` | Ergebnis als JSON (`ok`, `blockers`, `warnings`, `findings[]` mit `code`, `severity`, `path`, `message`). |

Exit-Code `0` bedeutet keine Blocker; Warnungen gehen ins Review. `1` bedeutet Blocker, `2` einen Aufruffehler. Clip-Längen kommen aus `SOURCE_SECONDS` (063). Erst damit greifen `ASSET_TOO_SHORT` und `ASSET_TAIL`.

## Regeln

| Code | Schwere | Prüft |
| --- | --- | --- |
| `SCHEMA_INVALID` | **Blocker** | Scene document violates the V1 contract (049) |
| `FILM_DURATION_ABSURD` | **Blocker** | Film shorter than 20 s or longer than 15 min |
| `SHOT_DURATION_ABSURD` | **Blocker** | Shot shorter than 0.5 s or longer than 60 s |
| `EMPTY_SCENE` | **Blocker** | Scene without shots |
| `EMPTY_SHOT` | **Blocker** | Shot shows nothing (no asset, no overlay, no animation) |
| `ASSET_SEGMENT_REUSED` | **Blocker** | The same part of an asset appears twice |
| `ASSET_TOO_SHORT` | **Blocker** | Shot runs past the end of its asset |
| `ASSET_TAIL` | **Blocker** | Shot reaches into the last 3 s of a clip (end cards, logos) |
| `ASSET_NO_SOURCE` | **Blocker** | Asset without source reference |
| `ASSET_NO_CREDIT` | **Blocker** | Asset without credit/licence line |
| `ASSET_RIGHTS` | Warnung (Veröffentlichung: Blocker) | Asset rights not cleared (blocker for publication) |
| `NUMBER_WITHOUT_EVIDENCE` | **Blocker** | Number in an info box or title without data or source reference |
| `INFO_BOX_CONCURRENT` | **Blocker** | More than one info box visible at the same time |
| `ASSET_OPENING` | Warnung | Clip used from its first 3 s (title cards, fades) |
| `STATIC_SHOT` | Warnung | Long shot without camera or diagram movement |
| `BLOCK_TOO_LONG` | Warnung | Shot longer than the story-rule maximum for its kind |
| `BLOCK_TOO_SHORT` | Warnung | Shot shorter than the story-rule minimum for its kind |
| `SAME_KIND_TWICE` | Warnung | Two graphics of the same kind, or the same clip, twice in a row |
| `SHARE_FOOTAGE_LOW` | Warnung | Less than 50 % real footage |
| `SHARE_GRAPHICS_HIGH` | Warnung | More than 30 % infographics and maps |
| `SHARE_TEXT_CARDS_HIGH` | Warnung | More than 8 % text cards |
| `TEXT_CARDS_IN_A_ROW` | Warnung | Two or more text cards in a row |
| `OVERLAY_COVERAGE_HIGH` | Warnung | Text overlays visible during more than 60 % of the film |
| `INFO_BOX_WORDY` | Warnung | Info box with more than 12 words |
| `OVERLAY_TOO_SHORT` | Warnung | Overlay visible shorter than its reading time |
| `INFO_BOX_TOO_LONG` | Warnung | Info box visible longer than 6 s |
| `SPEECH_TOO_FAST` | Warnung | Speech faster than 2.3 words per second on average |
| `SPEECH_GAP_SHORT` | Warnung | Less than 0.6 s between two sentences |
| `CUT_MID_SENTENCE` | Warnung | Cut in the middle of a spoken sentence |
| `SPEECH_IN_BREATH` | Warnung | Speech during a breathing shot |
| `BREATH_MISSING` | Warnung | More than 90 s of content without a breathing shot |
| `BRAND_FRAME` | Warnung | Brand intro/outro missing or not joined with a 9-frame crossfade |
| `ZOOM_TOO_STRONG` | Warnung | Camera zoom over 8 % within one shot |

Grundlage sind die Story-Regeln V1 ([scene-director-rules.md](scene-director-rules.md)) und die 063-Regeln (tailGuard 3 s, minIn 3 s, keine Wiederholung).

Kalibriert wurde am abgenommenen Hurrikanfilm (DEC-081):
- Bei Footage zählt der gleiche **Clip**, nicht die gleiche Shot-Art.
- Bewegte Footage darf bis 20 s stehen.
- Blocklängen haben 0,5 s Toleranz.
- Atempausen werden in langen Filmen je 90 s geprüft.

Die Clip-Prüfung nutzt die Shot-Dauer ohne Überblendung. Die exakte Render-Prüfung samt Überblendung bleibt `sourceFit` in 063.

## Nachweis

- `packages/video/qa/scene-lint.test.mjs` (CI: `scene-render-v1-check.yml`):
  - Ein sauberer Testfilm hat keinen Befund.
  - Für **jede** Regel gibt es eine bewusst schlechte Timeline, die genau diesen Code mit der festgelegten Schwere auslöst. Ein Test stellt sicher, dass keine Regel ohne Fall bleibt.
  - Dazu kommen Tests für Rechte (privat vs. Veröffentlichung), Clipwechsel, bewegte Footage und Satzpausen.
- Hurrikanfilm v2g: **0 Blocker, 61 Warnungen** (vor allem statische, lange Einstellungen in Kapitel 2–5 und zwei Kartenfolgen). Das sind Feinschliff-Hinweise wie im Abnahmebericht 2. Mit `--purpose publication` blockieren die 24 noch nicht geklärten Asset-Rechte: Der Film ist ein privater Test.
- Ältere Fassungen:
  - V1 hat 14 Blocker: wiederholte Asset-Abschnitte und Clip-Enden. Das sind genau die Fehler, die 063 im Review behoben hat.
  - v2 hat 1 Blocker: CIRA-Clip-Ende, behoben in v2g.
- Erster Fund im Echtbetrieb: Die drei P60-Clips hatten keine Quellenangabe. `build-scene-063.mjs` trägt jetzt die NASA-/NOAA-Quellseiten nach. Am Render ändert sich nichts.

## Grenzen

Der Linter sieht nur das Dokument, nicht die Bilder. Ob eine Einstellung tatsächlich ein Abspann, ein Logo oder ein schwarzes Bild ist, bleibt Aufgabe des Kontaktbogens und des menschlichen Reviews (011, V05–V08).
