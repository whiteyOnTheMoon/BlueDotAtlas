# Script-Pilot: Langform mit drei Themen (Roadmap 121)

Stand: 13.12.2026 · DEC-141 · Issue [#145](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/145) · Fixtures und Lauf: `tests/script-pilot/` (`node tests/script-pilot/pipeline.mjs`), Test `tests/script-pilot/script-pilot.test.mjs` (Teil von `pnpm test`)

## Vorgehen

Getestet wurden drei bewusst verschiedene Earth-Themen:

| Thema | Profil | Quellen |
| --- | --- | --- |
| **Hurrikan Polo und die Pazifiksaison 2026** | datenreich, gute Bilder | die für den abgenommenen 063-Film im Wortlaut geprüften Belege (NASA Earth Observatory, NOAA, NOAA GFDL, NASA SVS) |
| **Sehr starkes El Niño 2026/27** | komplexe Aussage: Indizes, Wahrscheinlichkeiten, „wahrscheinlich, nicht garantiert“ | NOAA CPC ENSO Diagnostic Discussion vom 10.12.2026, NOAA National Ocean Service (abgerufen am 13.12.2026) |
| **Todeszone im Golf 2026** | dünne Nachricht, Medienengpass am Meeresboden | NOAA National Ocean Service „What is a dead zone?“ (Stand 23.09.2026, abgerufen am 13.12.2026) |

Für jedes Thema gibt es einen Research Brief, eine Gliederung und einen Sprechtext. Darauf laufen die Produktionsfunktionen von M09:

1. Strukturplan (111)
2. Gliederungsprüfung (114)
3. Übernahme als Modellantwort und Narrationsprüfung (115)
4. Visual-Intents mit Lint (116)
5. Laufzeitschätzung (117)
6. Faktenprüfung (118)

Ein Modell wurde **nicht** aufgerufen. Der Polo-Text ist der vom Betreiber freigegebene V2-Sprechtext, je Segment mit seinen Belegen. Die beiden anderen Texte habe ich als Stellvertreter für die Modellantwort ausschließlich aus den Belegen geschrieben. Ein Lauf mit Gemini auf dem VPS steht aus (siehe Grenzen).

## Ergebnisse

| | Polo | El Niño | Todeszone |
| --- | --- | --- | --- |
| Strukturplan aus der Belegmenge (111) | Langform ~605 s, Hinweis „über 10 min braucht Begründung“ | Langform ~500 s | Kurzform ~275 s |
| Sprechtext | 1104 Wörter | 469 Wörter | 177 Wörter |
| Laufzeit (117) | **9,7 min, Langform** (der Film maß 10,1 min mit sieben statt sechs Kapiteln) | **4,3 min, Kurzform** | **1,9 min, zu kurz** |
| Faktenprüfung (118) | 0 Issues, 4 Warnungen | 0 Issues, 0 Warnungen | 0 Issues, 0 Warnungen |
| Visual-Intents (116) | 4 Bildarten, keine Texttafel, 1 Monotonie-Warnung | 4 Bildarten, keine Texttafel | 4 Bildarten, keine Texttafel, 1 Monotonie-Warnung |
| Ungenutzte geprüfte Claims | keine | keine | keine |
| **Entscheidung** | **Langform, geeignet** | **Langform abgelehnt, Kurzform ~4–5 min** | **Langform abgelehnt, höchstens Kurzmeldung; besser warten** |

### Polo: echte 8–10-Minuten-Eignung

Der Stoff trägt einen Langfilm, ohne Füllmaterial: Jeder Absatz stützt sich auf einen geprüften Beleg. Die Laufzeitschätzung trifft den gemessenen Film (9,7 gegen 10,1 min; die Differenz ist ein Kapitelwechsel weniger). Der Erzählfluss ist der des abgenommenen Films: Cold Open, Frage am Kapitelende, Mechanismus, Rekordsaison, Prognose-Grenzen, Ausblick.

Die vier Warnungen sind nachvollziehbar:

- `g-hook-5` („The answer is not in the sky…“) ist eine rhetorische Überleitung. Sie kann akzeptiert werden.
- `g-event-3` „historic“: Der Beleg sagt „most active season on record“. Das ist vertretbar, als Warnung zu akzeptieren.
- **`g-event-8` „Satellites watch every storm, day and night“ steht schon im abgenommenen V2 ohne Beleg.** Das ist ein echter Fund: Vor einer Veröffentlichung braucht der Satz einen Beleg (NOAA/NESDIS), sonst wird er gestrichen.
- `claim_overused` h1: Der Wärmekreislauf wird bewusst über vier Absätze erklärt.

**Zielkonflikte mit dem Template (111):** Der Hook läuft 75 s statt der vorgesehenen 40 s. Abschnitte 2 und 4 überschreiten ihr Budget leicht. Der Cold Open war in der Abnahme ausdrücklich gewünscht (Review 1: „nicht fesselnd“). Die Budgets sind darum Richtwerte, die Warnung bleibt sichtbar. Eine Anpassung des Templates ist nicht nötig.

### El Niño: komplexe Aussage, begründet kürzer

Der Planer schätzt aus 15 Belegen etwa 500 s. Ein quellentreuer Text, der Wahrscheinlichkeiten korrekt wiedergibt („greater than 81 percent“, „1 in 4“, „more likely, not guaranteed“), braucht aber nur 4,3 min. Eine Langform wäre nur durch Wiederholungen oder erfundene Folgenbeispiele (konkrete Fluten, Fischerei) zu erreichen. Beides schließen 117 und 118 aus. Die Entscheidung lautet daher Kurzform. Eine Langform wird erst sinnvoll, wenn geprüfte Folgen vorliegen (z. B. Saisonbilanzen im Frühjahr 2027).

**Fund:** Bei Prognosethemen überschätzt der Strukturplan die Länge. Maßgeblich ist die Laufzeitschätzung auf dem geschriebenen Text (117). Das ist so dokumentiert, der Planer bleibt unverändert.

### Todeszone: Medienengpass und dünner Stoff

Eine einzige Messzahl, ein Vorjahreswert und eine allgemeine Erklärung ergeben 1,9 min. Die Ursache für die kleine Fläche nennt die Quelle nicht. Der Text sagt das offen und erfindet keine Erklärung. Für das Bild gibt es nur die NOAA/LSU-Karte, eigene Diagramme und wenige Fotos. Bewegtbild vom Meeresboden fehlt. Die Visual-Intents verlangen dennoch Footage, die es nicht gibt, und 116 verbietet Texttafeln als Ausweg. **Langform abgelehnt:** Möglich ist höchstens eine Kurzmeldung. Besser ist es, das Thema mit der Messreihe in einen größeren Film zu Nährstoffen und Küsten einzubetten.

## Handprüfung gegen die Quellen

Die automatischen Prüfungen fanden in den Stellvertreter-Texten keine Issues. Die Durchsicht Satz für Satz gegen die Quellen fand trotzdem **drei Ausschmückungen ohne Zahl**, die regelbasiert nicht erkennbar sind:

| Text vorher | Problem | Korrektur |
| --- | --- | --- |
| „They named it after the Christ child“ | steht nicht in der Quelle | Wortlaut der Quelle: „El Niño de Navidad … El Niño means little boy“ |
| „Westerly winds now reach into the eastern Pacific“ | die Quelle spricht von Westwind-*Anomalien* | „they blow far more from the west than usual“ |
| „Ocean and air lock together and push each other on“ | Rückkopplung ist nicht belegt | ersetzt durch die belegte Einordnung als ENSO-Zyklus |
| „smaller than almost ever before“, „nutrients from fields“, „huge blooms“ | Verallgemeinerung bzw. nicht belegte Details | „all but one year since measurements began“, „run off the land“, „algae overgrow“ |

**Folgerung:** 118 erkennt Zahlen, Daten, Einheiten, fehlende Belege und offene Fragen. Inhaltliche Zuspitzungen ohne Zahl erkennt es nicht. Die Szenenfreigabe (119) bleibt deshalb eine redaktionelle Handprüfung gegen die Quellen und kein Klick nach grüner Ampel. Das steht so in DEC-141.

## Gefundene Schwäche, behoben

„… is not explained by the measurement itself“ wurde als nicht markierte offene Frage gemeldet. Die Hedge-Liste der Narrationsprüfung (115) kennt jetzt auch „not explained / understood / guaranteed“ und „unexplained“. Der Test hält das fest.

## Gegenprobe

Im echten Polo-Langtext wurden absichtlich drei Fehler eingebaut. Alle drei werden als Issue am richtigen Segment gemeldet:

- ACE 395 statt 359 → `unsupported_number`;
- 32 °F statt 32 °C → `unit_mismatch`;
- Atlantik-Zahlen ohne Beleg → `unsourced_fact`.

## Grenzen

- Ohne echten Modellaufruf prüft der Pilot die Pipeline und die redaktionellen Entscheidungen, nicht die Schreibqualität von Gemini. Ein Lauf auf dem VPS mit `script.outline` und `script.draft` für diese drei Briefs braucht die Freigabe des Betreibers: Preise eintragen, Kosten weit unter 1 €.
- Die Briefs sind Pilot-Fixtures und keine eingefrorenen TopicSnapshots aus dem Nachrichtenfluss.
- Polo-Medien: Die CIRA-Clips sind nur privat freigegeben (063). Vor einer Veröffentlichung ist eine erneute Rechteprüfung nötig.
