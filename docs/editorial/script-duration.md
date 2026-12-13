# Laufzeitschätzung aus dem Sprechtext (Roadmap 117)

Stand: 13.12.2026 · DEC-137 · Issue [#141](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/141) · Code: `@bluedotatlas/core/script-duration` (`duration-117-v1`), API `GET /api/v1/projects/<id>/script/duration`

## Modell

Die Werte stammen aus der gemessenen Zeitachse des abgenommenen 10-Minuten-Films (063 v2g, Gemini-Stimme Kore, `docs/film/hurricanes-9min-v2g.narration-timing.json`).

| Baustein | Wert | Herkunft |
| --- | --- | --- |
| Sprechtempo | 2,1 Wörter/s, inklusive Satzpausen innerhalb eines Absatzes | 1121 Wörter in 532,95 s Sprechzeit |
| Intro | 3 s | Erster Absatz beginnt bei Frame 90 |
| Pause zwischen Absätzen | 1 s | 40 Absatzwechsel, 40 s |
| Pause zwischen Kapiteln | 3 s | Sechs Kapitelwechsel mit je 3 s |
| Outro | 6 s | Schluss nach dem letzten Absatz |

**Kalibrierung:** Auf das Skript des Films angewandt ergibt die Schätzung 601,5 s. Gemessen wurden 604,1 s. Die Abweichung liegt unter 3 %, als Test festgeschrieben.

Für eine andere Stimme (M10) kann das Tempo mitgegeben werden: `?wordsPerSecond=1.8`.

## Ergebnis

- Wörter, Sprechzeit, Gesamtdauer in Sekunden und Minuten.
- Je Abschnitt: Wörter, Sekunden, Maximum aus dem Template 111 und Überschreitung.
- **Format:**
  - Ab 480 s Langform.
  - 150–480 s Kurzform.
  - Darunter „too_short“.
  - Über 600 s ein Hinweis, dass dafür ein schriftlicher Grund nötig ist.
- **Warnungen:**
  - Ein Abschnitt über seinem Budget soll gestrafft werden.
  - Ist der Stoff zu dünn, kommt **eine Warnung statt Aufblähen**.
- **`unusedMaterial`:** **ausschließlich geprüfte Claims des Briefs**, die das Skript noch nicht zitiert. Die Warnung sagt ausdrücklich: „nur aufnehmen, wenn sie der Geschichte dienen“. Gibt es keine, lautet sie: „kurz halten oder auf neue geprüfte Fakten warten – nicht strecken“.
- **Das System schlägt nie Füllfakten vor.** Es erzeugt keinen Text und ruft kein Modell auf.

## Nachweise

- `packages/core/tests/script-duration-117.test.mjs`:
  - Kalibrierung am Film.
  - Dünnes Skript: Vorschläge stammen nur aus dem Brief.
  - Budgetüberschreitung und mehr als 10 Minuten werden gemeldet.
  - Ein anderes Sprechtempo ändert die Schätzung.
- `scripts/check-duration-117.mjs`: Produktions-Build. Das synthetische Thema ergibt rund 50 s, „too_short“, eine Warnung und keine Füllfakten.
