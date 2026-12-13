# Textgrafiken und Legenden (Roadmap 058)

Stand: 13.12.2026 · Entscheidung: DEC-098 · Code: [`packages/video/graphics`](../../packages/video/graphics/text-graphics.mjs)

## Kurze Einblendungen

`shortInsert(kind, text, …)` erzeugt eine Overlay-Einblendung, die zum Szenenschema passt:

| Art | Stil | Grenze |
| --- | --- | --- |
| `place` (Ortsname) | `lower_third` | ≤ 36 Zeichen, Quelle nötig |
| `institution` (Institut) | `lower_third` | ≤ 48 Zeichen, Quelle nötig |
| `year` (Jahreszahl) | `lower_third` | `JJJJ` oder `JJJJ–JJJJ`, Quelle nötig |
| `key_value` (Kernwert) | `info_box` | ≤ 32 Zeichen; muss Wert und Einheit seiner DataRef zeigen (`+90 kt`), Quelle wird aus der DataRef übernommen |

## Automatische Prüfung

```bash
node scripts/check-text-graphics-058.mjs docs/film/hurricanes-9min-v2g.scene.json --protected docs/film/protected-regions-058.json
```

Die Prüfung läuft über jedes Overlay jedes Shots. Bei einem Blocker endet sie mit Exit-Code 1.

| Regel | Art | Inhalt |
| --- | --- | --- |
| `TEXT_SAFE_AREA` | Blocker | Box und Schrift bleiben in der 5-%-Grafik-Safe-Area (EBU R 95). Unterlängen und dünne Konturen dürfen in den Rand reichen. |
| `TEXT_OVERFLOW` | Blocker | Der Text passt einzeilig mit Innenabstand in seine Box. |
| `TEXT_CONTRAST` | Blocker | Kontrast ≥ 4,5:1 (WCAG AA) im ungünstigsten Fall, also wenn Box oder Kontur über reinem Weiß bzw. Schwarz liegt. |
| `TEXT_TOO_SMALL` | Blocker | Schrift ≥ 28 px bei 1080p |
| `TEXT_OVERLAP` | Blocker | Gleichzeitig sichtbare Overlays haben mindestens 8 px Abstand. |
| `TEXT_PROTECTED` | Blocker | Kein Overlay verdeckt einen eingetragenen wichtigen Bildbereich des Clips (`protected-regions-058.json`). |
| `TEXT_SUBJECT` | Warnung | Nur Titel dürfen die zentrale Motivzone von Footage verdecken (x 20–80 %, y 15–68 %), dort steht meist Sturm oder Auge. |
| `TEXT_READ_TIME` | Warnung | Sichtbar mindestens max(1,5 s; Wörter / 3 + 0,5 s) |
| `TEXT_IN_TRANSITION` | Warnung | Das Overlay endet, bevor die ausgehende Blende beginnt. |

### Wie gemessen wird

- **Textbreite:** aus den echten Laufweiten von DejaVu Sans (`dejavu-metrics.mjs`).
  - Mit rsvg nachgemessen: 3–5 px zu breit, also auf der sicheren Seite.
  - Unbekannte Zeichen zählen als breitester Großbuchstabe.
- **Geometrie und Farben:** entsprechen `overlaySvg` im Scene-Renderer. Ein Test liest das Renderer-SVG und meldet jede Abweichung.
- **Geschützte Bildbereiche:** Ein Bereich wird erst nach Sichtung des Kontaktabzugs eingetragen; unbekannte Positionen werden nicht geraten. Die Datei ist deshalb anfangs leer, und die zentrale Motivzone gilt für jedes Footage.

## Ergebnis am abgenommenen Film

| Film | Blocker | Warnungen |
| --- | --- | --- |
| v2g | 0 | 1: C7S04 „And the ocean is changing.“ ragt 12 Frames in die Schlussblende |
| Pilot V2 | 0 | 4: drei Quellenzeilen etwas zu kurz für vollständiges Lesen, eine Info-Box ragt in die Blende |

Der Worst-Case-Kontrast aller Stile liegt bei 9,0–16,6:1.

## Prüfung

- `node --test packages/video/graphics/text-graphics.test.mjs`: 6 Tests.
  - Abgleich mit dem Renderer.
  - Messgenauigkeit.
  - Kontrast.
  - Film ohne Blocker.
  - Je eine fehlerhafte Testszene pro Regel.
  - Kurze Einblendungen.
- CI führt die Tests und die Prüfung am Film aus.
