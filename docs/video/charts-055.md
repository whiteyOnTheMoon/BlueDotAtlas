# Animierte Wissenschaftsdiagramme (Roadmap 055)

Stand: 13.12.2026 · Entscheidung: DEC-096 · Code: [`packages/video/charts`](../../packages/video/charts/charts.mjs)

## Was es gibt

Vier Diagrammarten. Jede wird als deterministisches 1920×1080-SVG pro Frame erzeugt und kann als Standbild oder als 1080p30-Clip gerendert werden:

| Art | Funktion | Beispiel aus echten Daten |
| --- | --- | --- |
| Line-Chart | `lineChart` | ONI (Meerestemperatur-Anomalie Niño 3.4), OND 2024 – SON 2026: El-Niño-Aufbau bis +2,73 °C |
| Balken-/Vergleichsdiagramm | `barChart` | ACE Zentral-/Ostpazifik: 2018 (318) gegen 2026 (359,5), aus den DataRefs des Films |
| Messwert-Callout | `callout` | Hurrikan Polo: +90 kt in 24 h (≈ 167 km/h, umgerechnet mit 1 kt = 1,852 km/h) |
| Heatmap | `heatmap` | ONI 2015–2026 nach Jahreszeit; noch nicht veröffentlichte Werte sind als „n/a“ markiert |

Jedes Diagramm braucht **Titel, Einheit, Referenzzeitraum und Quellenzeile**. Fehlt eines davon, lehnt `validateChartSpec` die Spezifikation ab, und `chartFrame` rendert nichts.

## Daten

- `docs/data/noaa-cpc-oni-2015-2026.json` ist mit `scripts/import-oni-055.mjs` aus der NOAA-CPC-Tabelle `oni.ascii.txt` erzeugt (abgerufen am 13.12.2026, SHA-256 der Rohdatei in der Datei).
  - Rechte: Werk der US-Regierung (NOAA), gemeinfrei.
  - Neuer Abruf: `node scripts/import-oni-055.mjs <oni.ascii.txt> <JJJJ-MM-TT>`.
- Die Hurrikanwerte kommen aus den DataRefs des abgenommenen Films `hurricanes-9min-v2g.scene.json`, mit ihren Quellen.
- In `specs-055.mjs` steht keine von Hand eingetippte Zahl.

## Ehrliche Bewegung

Die Regel „Bewegung verzerrt die Aussage nicht“ wird im Test für mehrere Frames geprüft:

- Achsen, Ticks und Legende werden einmal aus den **vollständigen** Daten berechnet und stehen ab Frame 0. Es wird nie nachskaliert.
- Linien laufen in Zeitrichtung von links nach rechts. Ein schon gezeichneter Punkt bewegt sich nicht mehr.
- Balken beginnen bei der Nulllinie und wachsen mit derselben Kurve. Das Verhältnis 318 : 359,5 gilt deshalb in jedem Frame. Negative Balken sind verboten; vorzeichenbehaftete Werte gehören in ein Line-Chart.
- Zahlen zählen nicht hoch. Der Endwert wird erst eingeblendet, wenn das Element fertig gewachsen ist.
- Die Heatmap verwendet eine feste, symmetrische Farbskala von −3 bis +3 °C. Kein Wert wird gekappt.
- Zeitplan: Aufbau höchstens 55 % des Shots. Danach bleibt das Diagramm mindestens 45 % des Shots und mindestens 2 s stehen. Der Shot dauert mindestens 4 s.

## Rendern

```bash
node scripts/render-chart-055.mjs <ausgabeordner> --stills
```

```bash
node scripts/render-chart-055.mjs <ausgabeordner> --clips --seconds 8
```

- Die Ausgabe gehört in einen privaten oder Scratch-Ordner und wird nicht committet.
- Die Clips sind H.264, yuv420p und 30/1. Sie können wie andere Grafik-Clips in eine Szene eingebunden werden.
- Die vorhandene `diagram_build`-Infografik des Scene-Renderers bleibt unverändert. So bleiben die Fingerprints laufender Renderjobs gültig.

## Prüfung

- `node --test packages/video/charts/charts.test.mjs`: 10 Tests.
  - Echtheit des Datensatzes.
  - Pflichtangaben in jedem Frame.
  - Ablehnung unvollständiger Spezifikationen.
  - Feste Achsen.
  - Unbewegte Linienpunkte.
  - Gleiche Balkenverhältnisse in jedem Frame.
  - Heatmap-Werte und Legende.
  - Haltezeit.
  - Determinismus.
- CI rendert die Standbilder und vier 4-s-Clips und prüft jeden Clip auf 1920×1080, 30/1 und 120 Frames.
