# Dokumentarische Dramaturgie – Skript-Template (Roadmap 111)

Stand: 13.12.2026 · DEC-131 · Issue [#135](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/135) · Code: `@bluedotatlas/core/script-template` (`script-template-111-v1`)

Ein regulärer blueDotAtlas-Film folgt sechs Abschnitten. Jeder Abschnitt hat einen Zweck, ein Zeitbudget und erlaubte Ausnahmen. **Das Budget ergibt sich aus dem vorhandenen, geprüften Stoff, nicht aus dem 8–10-Minuten-Ziel.** Das folgt dem PRD und Kriterium V02 der [Video-Abnahme](../quality/video-acceptance.md). Ist der Stoff dünn, wird der Film kürzer oder das Thema abgelehnt. Füllmaterial wird nie vorgeschlagen.

## Abschnitte

| Abschnitt | Zweck | Pflicht | Mindeststoff | Sekunden je Punkt | Budget | Erlaubte Ausnahmen | Nie |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Hook** | Stärkste geprüfte Tatsache oder stärkstes Bild plus die Frage, die der Film beantwortet | ja | 1 | 15 | 10–40 s | Cold Open mitten im Ereignis | Zahl, die keine bestätigte Kennzahl ist; Übertreibung |
| **Kontext** | Ort und Zeit, warum der Ort wichtig ist, wie „normal“ aussieht | ja | 1 | 25 | 20–90 s | Mit „Ereignis“ zusammenlegen bei kurzem Einzelereignis | Allgemeine Geografie ohne Erklärwert |
| **Ereignis** | Was passiert ist, in Reihenfolge, mit datierten Beobachtungen und Kennzahlen | ja | 2 | 30 | 45–180 s | Bei langsamen Prozessen (Eis, Dürre) ein Trend über Jahre | Datum oder Zahl, die nicht im Brief steht |
| **Wissenschaftlicher Hintergrund** | Mechanismus, möglichst mit Karte, Grafik oder Animation | nein | 1 | 40 | 40–180 s | Entfällt ohne geprüfte Mechanismus-Aussage; darf vor dem Ereignis stehen | Attribution (z. B. Klimawandel) über die Quelle hinaus |
| **Folgen** | Auswirkungen, offene Fragen, Erwartungen der Fachleute, Unsicherheit als solche benannt | nein | 1 | 30 | 30–150 s | Nur offene Fragen, wenn Folgen noch nicht dokumentiert sind; Opferzahlen nur bestätigt und nie als Hook | Offene Frage als Prognose ausgeben |
| **Fazit** | Eine klare Erkenntnis, die aus dem Film folgt | ja | 0 | – | 15–45 s | – | Neue Fakten; themenfremder Aufruf |

Ein **Punkt** ist eine verwendbare, geprüfte Aussage (092: bestätigt oder eingeschränkt), ein Mechanismus oder eine dokumentierte Folge. Die Gliederung (114) ordnet die Claims des Research Briefs (093) den Abschnitten zu.

## Zeitbudget

- **Sprechtempo:** 2,1 Wörter pro Sekunde. Gemessen am abgenommenen 9-Minuten-Pilotfilm (063, v2g: 1121 Wörter in 532,95 s). Das Budget wird in Wörter umgerechnet.
- **Je Abschnitt:** Punkte × Sekunden je Punkt, begrenzt auf Minimum und Maximum. Zu viel Stoff wird gekappt mit dem Hinweis „die stärksten Punkte wählen“.
- **Format:**
  - **≥ 480 s:** Langform.
  - **> 600 s:** zusätzlich die Warnung, dass ein schriftlicher Grund nötig ist.
  - **150–480 s:** Kurzform, mit der Warnung „kürzer machen oder auf mehr geprüften Stoff warten, nicht auf 8 Minuten strecken“.
  - **Unter 150 s oder fehlender Pflichtstoff:** Ablehnung mit Begründung.
- **Gleicher Stoff ergibt die gleiche Planung.** Es gibt keinen Mechanismus, der Richtung 8 Minuten streckt.

## Beispiele

| Stofflage (Punkte je Abschnitt) | Ergebnis |
| --- | --- |
| Hook 1, Kontext 3, Ereignis 6, Wissenschaft 4, Folgen 4 | Langform, etwa 9 Minuten |
| Hook 1, Kontext 1, Ereignis 4, Folgen 1 | Kurzform, etwa 3,4 Minuten; Wissenschaft entfällt mit Hinweis |
| Kein Hook-Fakt, Ereignis 1 | Abgelehnt: Hook und Ereignis haben zu wenig Stoff |

## Verwendung

```ts
import { planScriptStructure } from '@bluedotatlas/core/script-template';
const plan = planScriptStructure({ hook: 1, context: 2, event: 5, science: 3, consequences: 2 });
// plan.format: 'long_form' | 'short_form' | 'reject'; plan.sections[i].seconds / .words / .notes
```

Die Gliederung (114), die Laufzeitschätzung (117) und der Skripteditor (119) bauen auf dieser Planung auf. Tests: `packages/core/tests/script-template-111.test.mjs`.
