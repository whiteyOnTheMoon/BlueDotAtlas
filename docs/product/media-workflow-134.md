# 134 – Medien- und Skript-Reihenfolge koordinieren

**Issue:** #158 · **Entscheidung:** DEC-165 · **Status:** zur Abnahme

## Zweck

Medienarbeit und Skript laufen in einer festen Reihenfolge, und Änderungen lösen nur die betroffenen Teiljobs aus. Es gibt keine Endlosschleife zwischen Mediensuche und Skript-Neugenerierung.

## Reihenfolge (MediaWorkflow)

```
Topic-Snapshot ─▶ erste Mediensuche (107) ─▶ erste Auswahl (104, von Hand)
      │                                              │
      ▼                                              ▼
Skript (112–120, von Hand) ─▶ Szenensuche (108) ─▶ Vorauswahl je Szene (110)
```

- Der Graph läuft nur vorwärts.
- Medien sind nie Eingabe des Skripts. Der Workflow startet nie eine Skript-Generierung; das Skript bleibt Handarbeit in Schritt 5.
- Automatisch laufen nur drei Medienjobs, jeweils nur bei geänderter Eingabe:

| Job | Eingabe (Fingerabdruck) | fällig wenn |
| --- | --- | --- |
| Erste Mediensuche | Topic und Snapshot-Version | noch keine Suche oder neuer Snapshot |
| Szenensuche | freigegebene Skriptfassung und Hash | Skript freigegeben, Suche fehlt oder gilt einer anderen Fassung |
| Vorauswahl | Skriptfassung, Hash, freigegebene Projektmedien | nach der Szenensuche; Auswahl fehlt, gilt einer anderen Fassung oder die Projektmedien haben sich seit dem letzten Lauf geändert |

## Keine Schleifen

- Jeder automatische Versuch wird mit seinem Fingerabdruck in `media_workflow_runs` protokolliert (append-only, im Audit als `project.media_workflow_job`).
- Ein Fingerabdruck läuft nie zweimal automatisch, auch nicht nach einem Fehler. Die Stufe steht dann auf „Tried“; von Hand lässt sie sich weiter starten.
- Ein Aufruf führt jeden Job höchstens einmal aus, in Graph-Reihenfolge. Ein zweiter Aufruf ohne Änderung tut nichts.
- Die Vorauswahl (110) überschreibt nie bestätigte oder von Hand gewählte Szenen.
- Ab Review, Freigabe oder Archiv ist nichts fällig (409 `media_locked`).

## Schritt 4

Oben in Schritt 4 steht „Media workflow“ mit den fünf Stufen und ihrem Zustand:

- **Done:** erledigt.
- **Due:** fällig.
- **Needs update:** Eingabe hat sich geändert.
- **Waiting:** wartet auf eine frühere Stufe.
- **Your turn:** Handarbeit.
- **Tried:** für diese Eingabe schon versucht.

Dazu kommen:

- Knopf „Run due media jobs (n)“: nur aktiv, wenn etwas fällig ist.
- Jobprotokoll.

Nach einem Lauf laden die übrigen Bereiche von Schritt 4 neu. Die automatische Erstsuche beim ersten Besuch (107) bleibt; das Panel folgt ihr, sodass nichts doppelt läuft.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/media-workflow` | Stufen, fällige Jobs, Protokoll |
| `POST /api/v1/projects/<id>/media-workflow` mit `{}` | fällige Jobs ausführen; Antwort `ran` (Job, Ergebnis) und neuer Stand; 201 wenn etwas lief, sonst 200 |

## Prüfung

- **Core:** `media-workflow-134`:
  - Graph azyklisch, kein Medienpfad zum Skript;
  - Reihenfolge;
  - nur betroffene Jobs bei neuem Snapshot, neuen Medien oder geändertem Skript;
  - Simulation ohne Schleife.
- **DB:** `media-workflow-134`:
  - Fakten aus der Datenbank;
  - fehlgeschlagener Versuch wird nicht wiederholt;
  - neuer Snapshot ist neue Eingabe;
  - Medien ändern den Fingerabdruck, nicht das Skript;
  - append-only und Prüfregeln.
- **E2E:** `scripts/check-media-workflow-134.mjs` in Chrome, Anbieter per Konfiguration aus, also ohne Netz:
  - erste Suche genau einmal;
  - Szenensuche und Vorauswahl in einem Lauf;
  - neues Medium führt nur zur Vorauswahl;
  - neuer Snapshot führt nur zur ersten Suche, Skript unverändert;
  - Fehler wird einmal protokolliert;
  - Eingabeprüfung, Sperre in Review, axe.

## Grenzen

- Medienänderungen vor dem ersten Orchestrator-Lauf einer Skriptfassung lösen keine automatische Vorauswahl aus; die Vorauswahl lässt sich jederzeit von Hand starten.
- Auf dem VPS braucht es Migration `0037_media_workflow_134`.
