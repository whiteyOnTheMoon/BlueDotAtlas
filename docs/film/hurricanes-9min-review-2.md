# Abnahmebericht 2 – Hurrikanfilm v2g (Gemini-Stimme Kore)

**BlueDotAtlas · Roadmap 063 ([Issue #87](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/87)) · Stand 12.12.2026 · Ergebnis: BESTANDEN**

## Geprüfter Film

- **Fassung:** v2g, Skript V2 (DEC-071), Gemini-Stimme Kore (DEC-073/075), eigene Musik und Farbkorrektur, Regel „letzte 3 s fremder Clips gesperrt“ (DEC-075).
- **Szene:** [`hurricanes-9min-v2g.scene.json`](hurricanes-9min-v2g.scene.json), 18.122 Frames = **10,07 min**, 9 Szenen, 59 Shots, 26 Clips plus Intro/Outro (DEC-080).
- **Sprachspur:** 1121 Wörter, 532,95 s Sprache, Ø 2,1 Wörter/s; auf dem VPS bit-identisch mit der eingecheckten Zeitachse (`063 FILM PREFLIGHT PASS`).
- **Render:** neuer VPS (DEC-077/079), Stand `f9f9c13`, `run-film-063.sh --film` mit Variante v2g. Ausgabe nur privat unter `.private-046/film-063v2g-01/` (`PRIVATE_INTERNAL_TEST_ONLY`).
- **Weg dorthin auf dem neuen VPS:** Medien mit festen SHA-256 wiederhergestellt (restore-film-063), 102 Gemini-Clips in drei Läufen geholt (Tageslimit, Zeitüberschreitung → DEC-076-Nachtrag), Erzählung erzeugt, Szene aus der gemessenen Zeitachse gebaut.

## Urteil des Betreibers (wörtlich, 12.12.2026)

> „video ist fertig. und ich habs mir angesehen.. gefällt mir sehr gut. die stimme ist vielleicht eine spur zu langsam, und hin und wieder sind 1-2 sekunden von einem clip der nicht ganz passt. im großen und ganzen bin ich aber sehr zufrieden damit..“

Danach: „feinschliff später“.

## Abgleich mit Abnahmebericht 1

| Kritik aus Bericht 1 | Stand v2g |
| --- | --- |
| Musik fehlt | eigene Musik mit Ducking (DEC-071) |
| Farbkorrektur fehlt | einheitliche Farbkorrektur (DEC-071) |
| Pausen zu lang | Absatzpausen ≤ 1,5 s, Kapitelpausen ≤ 3 s, im Test geprüft |
| Clips wiederholen sich, Intros sichtbar | kein Ausschnitt doppelt, Clips ab 3 s, letzte 3 s gesperrt – automatisch geprüft |
| Stimme einschläfernd | Gemini-Stimme Kore |
| Drehbuch nicht fesselnd | Skript V2 mit Cold Open und Spannungsbogen |

## Offener Feinschliff (nicht abnahmerelevant, später als eigene Fassung)

1. **Sprechtempo eine Spur schneller:** Gemini-Sprechstil „etwas zügiger“ vorgeben und die 102 Sätze neu holen (≈ 0,11 USD), Zeitachse neu messen, Szene neu bauen. Kein nachträgliches Beschleunigen des Tons.
2. **Einzelne 1–2 s unpassender Clip-Inhalt:** Der Betreiber notiert die Zeitpunkte; die Ausschnitte werden gezielt verschoben. Der QA-Linter (059) soll solche Stellen später vorab melden.

## Ergebnis für die Roadmap

- **063 abgeschlossen:** Das Qualitätsgate der Video-Engine ist bestanden – eine typisierte Scene-Director-Timeline rendert unterschiedliche Szenenarten (Footage, Karten, Infografik, Overlays, Atempausen), prüft Regeln automatisch und gibt 10 Minuten stabil und wiederaufnehmbar auf dem VPS aus.
- **Abnahmetor M04 erfüllt.** Die formal offenen M04-Aufgaben sind im [Roadmap-Index](../project/roadmap-backlog-m00-m13.md) mit dem Stand aus 063 vermerkt; der Rest wird zurückgestellt, bis der Wizard den Scene Director aufruft (M11).
- **Nächster Schritt:** M05, beginnend mit 064 (Routen- und Zugriffstrennung, dabei Web-Player auf dem neuen VPS).
- Keine Veröffentlichung. Vor jeder Veröffentlichung ist eine erneute Rechteprüfung nötig.
