# Render-Manifest V1 und Timeline-Vorschau (060)

**Roadmap:** 060 · **Issue:** #84 · **Entscheidung:** DEC-094 · **Code:** `packages/video/render-manifest/v1.mjs`, `scripts/render-manifest-060.mjs`

Das Render-Manifest `render-manifest.v1.json` legt fest, was eine Produktion ist, bevor gerendert wird. Die Quittung des Renderers (`scene-v1.mp4.receipt.json`) belegt danach, was herauskam.

## Inhalt

| Feld | Inhalt |
| --- | --- |
| `scene` | ID, Titel, Sprache, SHA-256 des kanonischen Szenendokuments, `publicationAuthorized` |
| `renderer`, `delivery` | Renderer und Version (`scene-v1.2-blend-index`), 1920 × 1080 bei 30 fps, Video- und Audioprofil, Farblook (`grade`) |
| `order` | Finale Reihenfolge aller Shots: Start, Länge, Übergang, Kamerabewegung, Overlays mit Quellen- und Datenverweisen |
| `order[].media` | **Media-In/Out** je Shot in Quellframes und Sekunden. „Out“ enthält die Frames, die die ausgehende Blende zusätzlich liest. |
| `media` | Verwendete Clips mit SHA-256, Credit, Quellen und Rechtestatus |
| `audio` | Sprechertext: WAV- und Skript-SHA-256, Anbieter, Modell, Stimme. Dazu Musik (SHA-256, Generator) und Intro-Klang. |
| `data`, `sources` | Nur die tatsächlich verwendeten Datenstände und Quellen, jeweils mit Prüfdatum |
| `manifestSha256` | SHA-256 über alle Felder davor |

## Regeln

- **Wiederholbar:** Das Manifest ist kanonisches JSON: sortierte Schlüssel, keine Zeitstempel des Laufs, keine Pfade. Gleicher Input ergibt bytegleich dasselbe Manifest und dieselbe Prüfsumme, unabhängig von der Schlüsselreihenfolge der Eingabe.
- **Unveränderbar:**
  - Das Manifest wird einmal geschrieben (`wx`).
  - Ein erneuter Lauf mit gleichem Input findet dasselbe Manifest vor (`unchanged`). Ein anderes Manifest unter demselben Namen wird abgelehnt.
  - Jede Änderung ergibt eine andere Prüfsumme: anderer In-Punkt, andere Stimme, anderer Look, andere Musik.
- **Prüfbar:** `verifyRenderManifest` erkennt nachträgliche Änderungen am Inhalt.
- **Im VPS-Filmlauf:** `render-film-063.mjs --render` schreibt das Manifest vor dem Rendern in den Ausgabeordner.

## Timeline-Vorschau

`timeline-preview.svg` ist ein Streifen mit einem Block je Shot:
- die Farbe zeigt die Shot-Art;
- der Tooltip zeigt Zeit sowie Clip mit In/Out;
- Textüberblendungen erscheinen als Balken darüber;
- dazu kommen eine Minutenskala und eine Legende.

Die Vorschau ist ebenfalls deterministisch und braucht keine Medien. Mit ihr prüft man vor einem Render, ob Rhythmus, Grafiken und Atempausen stimmen.

## Aufruf

```bash
pnpm --filter @bluedotatlas/core build
```

```bash
node scripts/render-manifest-060.mjs docs/film/hurricanes-9min-v2g.scene.json docs/film/hurricanes-9min-v2g.narration-timing.json <privater-ordner> --grade --music
```

Hurrikanfilm v2g, mit Farblook und Musik wie beim VPS-Lauf:
- 59 Shots, 26 Clips, 32 Quellen;
- Manifest `87b1468681f9…`, zweimal erzeugt bytegleich.

Tests: `packages/video/render-manifest/v1.test.mjs` (CI `scene-render-v1-check.yml`).
