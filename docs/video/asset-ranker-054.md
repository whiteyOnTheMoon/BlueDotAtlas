# Medien-Auswahl mit erklärbarer Priorisierung (054)

**Roadmap:** 054 · **Issue:** #78 · **Entscheidung:** DEC-091

Der Asset-Ranker (`packages/video/scene-director/asset-ranker.mjs`) bewertet für jede Einstellung, wie gut ein Clip passt. Er wählt automatisch nur, was alle Prüfungen bestanden hat. Jede Entscheidung wird mit Begründung gespeichert.

## Erst Sperren, dann Punkte

**Sperren** (`GATES`): Ein Clip mit offener Sperre wird **nie automatisch gesetzt**.

| Sperre | Freigabe möglich | Bedeutung |
| --- | --- | --- |
| `RIGHTS_BLOCKED` | **nein** | Lizenz im Rechte-Manifest gesperrt |
| `TOO_SHORT` | **nein** | nutzbarer Teil (ab Einstieg 3 s bzw. `usable_from`, ohne letzte 3 s) kürzer als die Einstellung |
| `RIGHTS_UNREVIEWED` | ja | Rechte nicht `APPROVED` |
| `NOT_CLEARED_FOR_PUBLICATION` | ja, nur mit Freigabe für `publication` | nur für private Tests freigegeben (`--purpose publication`) |
| `NOT_VIEWED` | ja | keine Sichtung des Betreibers (Kontaktbogen) |
| `QUALITY_ISSUE` | ja | bekanntes Problem (eingebrannter Text, Logos) |
| `RESOLUTION_LOW` | ja | unter 1920 px Breite |
| `NO_MOTIF` | ja | zeigt keines der gewünschten Motive |

**Punkte** (höchstens 100, jeder Faktor mit Begründung):

| Faktor | Punkte |
| --- | --- |
| Motiv | 40 × Anteil der gewünschten Motive |
| Ort | 15 bei Treffer; 7,5 ohne Ortswunsch oder bei globaler Ansicht |
| Zeitraum | 15 bei Treffer; −3 je Jahr Abstand; 7,5 ohne Wunsch; 5 bei unbekanntem Jahr |
| Auflösung | 10 ab 3840 px, 8 ab 1920 px |
| Lizenz | 10 bei Freigabe zur Veröffentlichung; 6 bei Freigabe nur für private Tests |
| Qualität | 10, abzüglich 5 je bekanntem Problem und 3 ohne Sichtung |
| Wiederholung | −8 je bisheriger Verwendung |

**Entscheidung** (`selectAsset`):
- `selected`: Der beste Clip **ohne offene Sperre** wird gesetzt. Ein geprüfter Clip gewinnt immer gegen einen besser bewerteten mit offener Sperre.
- `needs_approval`: Nichts wird gesetzt. Der Vorschlag nennt den Clip und die offenen Sperren.
- `no_candidate`: Nichts ist verwendbar. Dann greift die Fallback-Hierarchie (051).

Die Begründung (`why`) listet die Faktoren nach Gewicht, zum Beispiel: `motif +40 (shows polo), place +15 (in pacific), …`.

## Freigaben

Freigaben stehen in `docs/film/asset-approvals-054.json` und werden **nur auf ausdrückliche Entscheidung des Betreibers** eingetragen. Ein Eintrag nennt:
- Asset und Sperren (oder `*`);
- Umfang (`private_test` oder `publication`);
- wer freigegeben hat und wann;
- optional die Einstellung (`needId`).

Eine Freigabe für ein anderes Asset, eine andere Einstellung, eine andere Sperre oder einen anderen Umfang zählt nicht. Erster Eintrag: `P60-VID-001`, siehe unten.

## Aufruf und gespeicherte Auswahl

```bash
node scripts/select-assets-054.mjs docs/film/hurricanes-9min-v2g.narration-timing.json /tmp/selection-054.json
```

Gelesen werden:
- die drei Rechte-Manifeste (Pilot, V2, 063);
- der Medienkatalog 052 (Motive, Ort, Jahr, bekannte Probleme);
- die Freigaben.

Das Auswahlprotokoll enthält je Absatz Entscheidung, Begründung und die besten drei Kandidaten mit ihren offenen Sperren. Mit `--purpose publication` endet der Aufruf mit Exit 1, solange etwas offen ist.

Der **Shot-Planner 052** sieht nur Clips, die die einstellungsunabhängigen Sperren bestehen (Rechte, Sichtung, Qualität, Auflösung) oder freigegeben sind. Er meldet, welche Clips er nicht plant.

## Ergebnis am Hurrikanfilm

**Private Tests, 47 Absätze:**
- 37 Absätze automatisch gesetzt.
- 10 Absätze brauchen eine Entscheidung. In ihrem Text erkennt der Katalog kein Motiv (`NO_MOTIF`, etwa „How does a storm do that?“). Dort braucht es ein Storyboard-Motiv oder eine Wahl des Betreibers.

**Nicht automatisch gesetzt:**
- `P60-VID-ALT-004` (Saildrone, Lizenz gesperrt): auch nicht mit Freigabe.
- `P60-VID-002` (Ernesto): Rechte nicht geprüft, nicht gesichtet.
- `F063-K17` (Gulf dive): eingebrannte Simulationswerte.
- **`P60-VID-001` (ISS-Zeitraffer Oma): nur 1080 × 720 px.** Der Clip steckt im abgenommenen Film. Der Betreiber hat ihn am 13.12.2026 **nur für private Tests** freigegeben (`RESOLUTION_LOW`, Umfang `private_test`: „ja, freigabe aber nur für den test“). Für eine Veröffentlichung gilt die Sperre weiter.

**Veröffentlichung:** Kein Clip wird gesetzt, weil alle Medien nur für private Tests freigegeben sind. Das ist die erwartete Rechte-Nachprüfung vor jeder Veröffentlichung.

## Grenzen

- Motive, Orte und Jahre kommen aus Schlüsselwörtern und Katalogdaten, nicht aus Bildanalyse.
- Die Auswahl ersetzt weder Kontaktbogen noch Abnahme.
- Medien aus neuen Quellen (Suche, Import) brauchen zuerst einen Manifest-Eintrag. Ohne Eintrag gilt ein Clip als ungeprüft.
