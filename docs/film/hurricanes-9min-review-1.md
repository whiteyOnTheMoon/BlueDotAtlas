# Abnahmebericht 1 – erster privater 9-Minuten-Hurrikanfilm

**BlueDotAtlas · Roadmap 063 ([Issue #87](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/87)) · Stand 04.12.2026**

## Geprüfter Film

- **Datei:** `.private-046/film-063-01/scene-v1.mp4` (privat). 15.558 Frames, 8,64 min, `30/1`, 672 MB, SHA-256 `98fd2492ab4dbedb39f1dbed883281a110c042c3943719e1a7031fd3d0828c4b`.
- **Render auf dem VPS (Stand `b74072d`) in drei Läufen:**
  1. bei Teil 17/93 durch das Sitzungsende beendet;
  2. bei Teil 85/93 durch den Host-Watchdog gestoppt (MemAvailable < 2048 MiB, Container nicht OOM);
  3. **85 Teile übernommen**, die letzten 8 gerendert; Volldecode fehlerfrei.

  Damit ist die Wiederaufnahme (062) im echten Betrieb nachgewiesen.
- **Sprachspur:** Auf dem VPS gibt sie exakt die eingecheckte Timeline wieder.

## Urteil des Betreibers (wörtlich, 04.12.2026)

> „musik fehlt, colorgrading, die sprechpausen sind jetz viel zu lang (max 2-3 sekunden denke ich wäre ok), die clips wiederholen sich (und hin und wieder wird ein intro angezeigt, besser erst ab 3 sekunden oder so starten). die stimme klingt bisschen einschläfernd, da wäre eine menschllichere stimme besser (eventuell gemini, auch wenn ich dafür bezahlen muss). sprechtempo könnte allgemein leicht erhöht werden. drehbuch ist auch irgendwie nicht fesselnd...“

Danach (DEC-070): „arbeiten wir für die demovideos mit kostenfreier option, danach grade wir up wenn story, videoqualität usw passt. musik kostenlos. reihenfolge passt“

## Maßnahmen

| # | Kritik | Maßnahme | Status |
| --- | --- | --- | --- |
| 1 | Drehbuch nicht fesselnd | [Skript V2](hurricanes-9min-script-v2.md): Cold Open, Spannungsbogen mit Fragen und Überleitungen, aktive Sprache, gleiche Belege | Entwurf zur Freigabe |
| 2 | Pausen zu lang (max. 2–3 s) | Atempause am Kapitelende 8 s → **2,5 s**; Absatzpause ≈ 1 s | nach Skriptfreigabe |
| 3 | Tempo leicht erhöhen | Kokoro-Tempo 0,9 → 1,0; die 050-Regel „≤ 2,3 Wörter/s“ wird auf Betreiberwunsch gelockert | nach Skriptfreigabe |
| 4 | Stimme einschläfernd | vorerst **kostenlos**: Stimmproben anderer lokaler Kokoro-Stimmen zur Auswahl. Gemini TTS (kostenpflichtig) erst als späteres Upgrade | Stimmproben folgen |
| 5 | Clips wiederholen sich | mehr NASA/NOAA-Material plus Regel „kein Ausschnitt doppelt“, automatisch geprüft | offen |
| 6 | Clip-Intros sichtbar | Einstiegspunkt jedes Clips ≥ 3 s | offen |
| 7 | Musik fehlt | **kostenloses** Musikbett aus geklärter Quelle (CC0/gemeinfrei) mit Ducking nach 043 | offen |
| 8 | Farbkorrektur | einheitlicher Look (057, zweiter Teil) | offen |

**Reihenfolge (vom Betreiber bestätigt):** erst das Drehbuch, dann Stimme und Musik, dann Clips und Farbkorrektur, danach der neue Render.
