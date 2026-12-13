# Zeitmarken, Szenen-Timeline und Untertitel (Roadmap 128)

**Status:** zur Abnahme · **Entscheidung:** DEC-148 · **Issue:** #152

Zu jedem fertigen Take erzeugt das Voice Studio die Zeitmarken jedes Wortes und jedes Segments, die Szenen-Timeline und Untertitel. Grundlage ist das gespeicherte Audio des Takes (126). Neue Provider-Aufrufe oder Kosten entstehen dabei nicht.

## Warum ein eigener Abgleich

Gemini 2.5 Flash TTS und Kokoro liefern nur Audio, keine Wortzeiten. Deshalb gleicht `@bluedotatlas/core/narration-timing` den Sprechertext separat mit dem Audio ab:

1. **Sprache und Pausen:** Das Audio wird in 10-ms-Rahmen nach Energie ausgewertet (Schwelle 30 dB unter dem lautesten Rahmen, mindestens −50 dBFS). Daraus ergeben sich Beginn und Ende der Sprache und alle inneren Pausen ab 120 ms.
2. **Anker:** Jedes Satzzeichen im Text (Satzende oder Komma, Semikolon, Doppelpunkt, Gedankenstrich) ist eine erwartete Pause. Ein monotoner Abgleich (dynamische Programmierung) ordnet sie den nächstliegenden erkannten Pausen zu. Pausen ohne Satzzeichen, etwa Atempausen, bleiben frei: Dort beginnt kein Wort.
3. **Wörter:** Zwischen zwei Ankern werden die Wörter einer Phrase nach Gewicht auf die gesprochene Zeit verteilt. Das Gewicht ist `1 + 0,5 · Silben + 0,3 · Buchstaben`; Ziffern zählen wie Silben, `%`, `°` und `&` doppelt. Diese Mischung hält den Fehler klein, egal ob die Sprechdauer eher den Silben oder den Buchstaben folgt (gemessen an synthetischen Sprechmodellen: schlechtester Wortbeginn 0,05–0,11 s statt 0,06–0,39 s mit reinem Silbengewicht).

Das Ergebnis ist **deterministisch**: Gleiches Audio und gleicher Text ergeben dieselben Zeiten. Es wird daher bei jeder Anfrage aus dem append-only gespeicherten Audio abgeleitet; eine eigene Tabelle oder Migration gibt es nicht. Die Untertitel zeigen den **Skripttext**, nicht die Aussprache-Umschrift aus 125.

## Montage und Szenen-Timeline

Der Take wird nach festen Abständen montiert (`NARRATION_ASSEMBLY`): 0,12 s Vorlauf, 0,28 s zwischen Segmenten derselben Szene, 0,6 s zwischen Szenen, 0,35 s Nachlauf. Jedes Segment erhält Start, Ende, Sprachbeginn und -ende sowie seine Wörter in absoluten Sekunden. Jede Szene (Skriptabschnitt) läuft vom Beginn ihres ersten bis zum Ende ihres letzten Segments. Diese Timeline übernimmt der Renderer in 129 (TimelineUpdate).

## Untertitel

- Cues bleiben innerhalb eines Segments und enden an Satzenden. Lange Sätze werden an Kommas geteilt (ab 42 Zeichen), spätestens bei 2 × 42 Zeichen oder 7 s.
- Höchstens zwei Zeilen zu je 42 Zeichen; der Umbruch wird ausbalanciert und kommt bevorzugt nach einem Satzzeichen.
- Kurze oder dichte Cues bleiben länger stehen, mindestens 1 s, bis zum Lesetempo von 17 Zeichen/s. Dabei halten sie 80 ms Abstand zum nächsten Cue und überlappen nie.
- **Lesbarkeitsprüfung** (`subtitleQa`):

  | Prüfung | Bedingung | Einstufung |
  | --- | --- | --- |
  | Lesetempo | über 20 Zeichen/s | Problem |
  | Lesetempo | über 17 Zeichen/s | Warnung |
  | Dauer | unter 1 s oder über 7 s | Warnung |
  | Zeile | über 42 Zeichen | Problem |
  | Zeilenzahl | mehr als 2 Zeilen | Problem |
  | Überlappung | Cues überschneiden sich | Problem |
  | Abgleich | weniger als die Hälfte der Satzzeichen fand eine Pause | Warnung („erst anhören“) |

## API (nur Admin, nur fertige Takes)

| Route | Inhalt |
| --- | --- |
| `GET …/voice/narration/takes/<takeId>/timing` | `{ timing, cues, qa }` für das Studio |
| `GET …/takes/<takeId>/timestamps.json` | Timeline mit Wörtern, als Download |
| `GET …/takes/<takeId>/subtitles.vtt` | WebVTT (`text/vtt`) |
| `GET …/takes/<takeId>/subtitles.srt` | SRT, als Download |
| `GET …/takes/<takeId>/audio.wav` | montierter Take genau nach Timeline; 409, wenn die Segmente verschiedene Sample-Raten haben |

Für alle Routen gilt:

- Query-Parameter → 400.
- Fremdes Projekt → 404.
- Laufender oder fehlgeschlagener Take → 409 `take_not_finished`.
- Andere Methoden → 405.

## Studio

Unter dem Take erscheint „Timing and subtitles“:

- der ganze Take als ein Audio;
- ein Live-Untertitel, der dem Abspielen folgt;
- die Szenen-Timeline mit hervorgehobener aktiver Szene;
- die Untertitel-Prüfung mit Befunden;
- alle Cues in einer Liste;
- Downloads von `timestamps.json`, `subtitles.vtt` und `subtitles.srt`.

## Nachweis

- `packages/core/tests/narration-timing-128.test.mjs` prüft:
  - Sprach- und Pausenerkennung;
  - Wortzeiten gegen bekannte Wahrheit (schlechtester Wortbeginn < 0,25 s);
  - Atempausen ohne Wort;
  - Montageabstände und Szenengruppen;
  - montiertes Audio;
  - Cues ohne verlorene Wörter;
  - schnelle oder überlange Cues;
  - schwachen Abgleich;
  - die Formate WebVTT und SRT.
- `scripts/check-timing-128.mjs` (Produktionsbuild, lokaler Gemini-Ersatz, der jedes Wort als Klangimpuls mit Pausen an Satzzeichen „spricht“):
  - **Abnahme:** 49 Wörter liegen in der richtigen Reihenfolge, das Wort nach einer Pause beginnt höchstens 50 ms daneben, der schlechteste Wortbeginn liegt unter 0,2 s (gemessen 0,08 s).
  - Die 6 Szenen erscheinen in Skriptreihenfolge; die Untertitel-Prüfung meldet 0 Probleme.
  - Alle Dateien lassen sich herunterladen.
  - Beim Springen im montierten Take zeigt das Studio den Cue mit dem gesprochenen Wort und markiert die richtige Szene. Zwischen zwei Szenen erscheint kein Untertitel.
  - 1280/390 px, axe 0; die Guards greifen.

## Grenzen

- Kein phonetisches Forced Alignment: Die Zeiten sind an Pausen verankert und innerhalb einer Phrase geschätzt. Bei schnellem, pausenarmem Sprechen meldet die Prüfung einen schwachen Abgleich.
- Ob Untertitel und Szenen hörbar passen, entscheidet der Betreiber beim Abhören vor der Freigabe in 129.
- Es wurde kein echter TTS-Aufruf gemacht; der Nachweis nutzt synthetisches Audio.
