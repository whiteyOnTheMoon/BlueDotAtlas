# Visual- und Animation-Intents je Segment (Roadmap 116)

Stand: 13.12.2026 · DEC-136 · Issue [#140](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/140) · Code: `@bluedotatlas/core/visual-intents`, API `/api/v1/projects/<id>/script/visual-intents`

Jedes Sprechertext-Segment bekommt eine **visuelle Aufgabe**. Sie steht im Skriptmodell (112) in `visualIntent` und `animationIntent`, getrennt vom Text.

## Felder

| Feld | Inhalt |
| --- | --- |
| `kind` | Bildtyp: footage, still, map, chart, diagram, timeline, (text_card, brand) |
| `subject` | Motiv, z. B. „Where: Synth Coast“ oder „How it works: …“ |
| `dataNeeds` | Daten für Karte oder Grafik, mit Claim (z. B. „0.6 °C (c4)“) |
| `sourceNeeds` | Claims, deren Quellen das Bild nennen oder zeigen muss |
| `tempo` | calm, medium oder fast, je Abschnitt (Hook fast, Kontext/Wissenschaft/Fazit calm, sonst medium) |
| `variants` | Ersatzbilder nach der Fallback-Hierarchie 051; Texttafel nur als letzter Ausweg |
| `animationIntent.kind` | Passend zum Bildtyp: map → map_flight, chart → chart_reveal, diagram → diagram_build, timeline → timeline_reveal, still → ken_burns, footage → keine zusätzliche Kamerafahrt |

## Ableitung (ohne Modell, kostenlos, deterministisch)

Die erste passende Regel entscheidet.

1. **Eine Bildmöglichkeit der Gliederung (114)** für einen zitierten Claim hat Vorrang.
2. **Mechanismus** (Abschnitt Wissenschaft oder Wörter wie „fuel“, „evaporates“, „warm water“) ergibt `diagram`.
3. **Zahl mit Trend** („since“, „than“, „record“ …) ergibt `chart`.
4. **Zahl ohne Datum** ergibt `chart`.
5. **Datum im Ereignis-Abschnitt** mit mehreren Belegen ergibt `timeline`.
6. **Ortsbezug** (landfall, coast, region …) oder Abschnitt Kontext ergibt `map`.
7. **Sonst** `footage` mit der Footage-Idee des Briefs, z. B. „Satellite loop … (rights to check)“.

`POST …/visual-intents` mit `{parentVersion, overwrite?}`:
- füllt fehlende Intents und speichert eine neue Skriptversion;
- **lässt von Hand gesetzte Intents stehen**, außer bei `overwrite: true`;
- lässt den Text unverändert.

Ein freigegebener Abschnitt geht nur dann auf `needs_review`, wenn sich seine Regie ändert. Ohne Änderung entsteht keine neue Version.

## Prüfung (`lintVisualIntents`)

- **Problem:** Ein Segment ohne visuelle Aufgabe.
- **Problem:** Eine Texttafel als Hauptbild. **Reine dekorative Texttafeln sind kein Standard.**
- **Warnung:** eine Grafik ohne Daten, ein Segment ohne Ersatzbild, viermal derselbe Bildtyp in Folge.

`GET …/visual-intents` liefert `visual-intents.v1` mit einer Zeile je Segment (Abschnitt, Dauer, Intents) und der Prüfung. Das ist die Vorlage für die Mediensuche (M08) und den Renderer.

## Grenzen

- Die Regeln sind Wortmuster. Feinere Entscheidungen trifft die Redaktion im Editor (119).
- Ob ein passendes, freigegebenes Bild existiert, prüft erst die Medienauswahl (054/M08). Bis dahin sind die Ersatzbilder beschrieben.

## Nachweise

- `packages/core/tests/visual-intents-116.test.mjs`
- `scripts/check-visual-intents-116.mjs`: Produktions-Build. Ergebnis: alle Segmente mit visueller Aufgabe, fünf verschiedene Bildtypen, keine Texttafel; ein Hand-Intent übersteht eine erneute Ableitung.
