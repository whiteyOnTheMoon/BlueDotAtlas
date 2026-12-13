# Ausspracheglossar (Roadmap 125)

Stand: 13.12.2026 · DEC-145 · Issue [#149](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/149) · Code: `@bluedotatlas/core/pronunciation` (`pronunciation-125-v1`), Migration `0022_pronunciations_125`, Panel „Pronunciation“ in Wizard-Schritt 6

## Was umgeschrieben wird

Der Text wird umgeschrieben, bevor er die Stimme erreicht, und zwar in jeder Probe (124) und später in der Vertonung (126).

1. **Zahlen und Einheiten** (nur direkt hinter einer Zahl):
   - `15.2°N` wird zu „15.2 degrees north“;
   - `30°C` wird zu „30 degrees Celsius“, `-2 °C` zu „minus 2 degrees Celsius“;
   - `12%` wird zu „12 percent“;
   - `1,200` wird zu „1200“;
   - km/h, m/s, mph, hPa, mb, kt, km², km, cm und mm werden ausgeschrieben.
2. **Glossar** (ganze Wörter, längere Begriffe zuerst, keine doppelte Ersetzung):
   - Behörden: NASA → „Nassa“, NOAA → „Noah“, NHC/ESA/USGS buchstabiert, NESDIS, Copernicus.
   - Akronyme: ENSO, GOES, MODIS, VIIRS, Sentinel-2/-3.
   - Wissenschaftliche Begriffe: El Niño, La Niña, Coriolis, cumulonimbus, Saffir-Simpson, chlorophyll.
   - Orte: Yucatán, Gulf of Guinea.
   - Behörden und Akronyme werden nur in Großschreibung ersetzt („Nasa“ bleibt unverändert).

**Provider-spezifische Hinweise:**

- Gemini und der Test-Adapter lesen eine natürliche Umschreibung. Großbuchstaben werden vermieden, weil Gemini sie buchstabiert.
- Kokoro (offline) erhält für Einträge mit IPA sein Markup `[NOAA](/nˈoʊə/)`.
- SSML gibt es bei keinem der drei Provider.

## Pro Video überschreiben

- Einträge eines Videos ersetzen den Standardeintrag mit demselben Begriff (ohne Rücksicht auf Groß- und Kleinschreibung) oder fügen neue hinzu, zum Beispiel einen Sturmnamen.
- Jede Speicherung ist eine neue Version in `project_pronunciations` (append-only, mit Audit, `parentVersion` gegen Überschreiben).
- Entfernen speichert eine neue Version ohne den Eintrag. Danach gilt wieder der Standard.
- Andere Videos sind nicht betroffen.
- Eingaben werden geprüft: höchstens 200 Einträge; keine Steuerzeichen, Klammern oder Markup (`<speak>`); bekannte Arten (acronym, agency, place, scientific, unit, term).

**Test im Panel:**

- „Show spoken text“ zeigt kostenlos, was die Stimme erhält, und welche Regeln gegriffen haben.
- „Listen with this voice“ spricht den Testsatz (höchstens 300 Zeichen) mit der gewählten Stimme. Die Probe ist gecacht und budgetiert wie in 124 (`voice_previews.purpose = 'pronunciation'`, ohne Skriptversion).
- Der Cache-Schlüssel enthält den umgeschriebenen Text. Eine geänderte Regel ergibt also eine neue Probe.

## API

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/v1/projects/<id>/voice/pronunciations` | Standards, Projekteinträge (letzte Version), zusammengeführte Liste |
| POST | `/api/v1/projects/<id>/voice/pronunciations` | `{parentVersion, entries, note?}` speichert die nächste Version (201; 409 `version_conflict`) |
| POST | `/api/v1/projects/<id>/voice/pronunciations/test` | `{text}` zeigt den umgeschriebenen Text; mit `{listen: true, presetId, voiceId, language?, speed?, style?}` auch die Audio-Probe |

## Nachweis

- `packages/core/tests/pronunciation-125.test.mjs`: Testwörter jeder Art, Zahlen und Einheiten, ganze Wörter, Überschreiben pro Video, Kokoro-IPA, Validierung.
- `packages/db/tests/pronunciations-125.integration.test.ts`: Versionen, Konflikt, pro Video, append-only, Audit; Proben ohne Skriptversion nur für `pronunciation`.
- `scripts/check-pronunciation-125.mjs` (Produktions-Build, lokaler Gemini-Ersatz):
  - **Abnahme:** Die Testwörter kommen umgeschrieben bei der Stimme an und werden in Schritt 6 abgespielt.
  - Überschreiben in der UI ändert genau dieses Video. Entfernen stellt den Standard wieder her.
  - Cache-Treffer ohne Provider-Aufruf; 390 px ohne horizontales Scrollen; axe 0 ernste Befunde.

## Grenzen

- „Hörbar korrekt“ ist bisher nur über den Text nachgewiesen, den die Stimme erhält. Das Anhören mit echter Gemini-Stimme folgt, sobald der Betreiber Preis und Schlüssel freigibt. Umschreibungen, die falsch klingen, werden pro Video überschrieben oder im Standard korrigiert.
- Die Standardliste ist bewusst kurz. Neue Begriffe kommen aus den Pilotfilmen hinzu.
