# 108 – Szenenspezifische zweite Suche

**Issue:** #132 · **Entscheidung:** DEC-158 · **Status:** zur Abnahme

## Zweck

Die erste Suche (107) kennt nur das Topic. Sobald das Skript freigegeben ist (120), prüft Schritt 4 jede Szene: Wie viele Einstellungen braucht sie, wie viele passende Medien hat das Projekt schon, und wo fehlt etwas? Nur für die Lücken wird gezielt gesucht.

## Abdeckung je Szene

Der Plan `scene-search-108-v1` entsteht aus der aktuell freigegebenen Skriptfassung (Version und Inhalts-Hash) und den visuellen Aufgaben (116). Gleiche Fassung und gleiche Projektmedien ergeben immer denselben Plan.

- **Gesucht wird nur für** Szenen vom Typ Footage oder Standbild. Karten, Diagramme, Charts und Timelines baut der Renderer; Szenen ohne visuelle Aufgabe werden übersprungen.
- **Benötigte Einstellungen:** Szenendauer geteilt durch die Einstellungslänge des Tempos (ruhig 8 s, mittel 6 s, schnell 4 s), aufgerundet.
- **Passende Projektmedien:** Bild- oder Videomedien, die für das Projekt freigegeben sind (104) und das Motiv zeigen: mindestens zwei Stichwörter des Motivs im Titel (oder alle, wenn es weniger gibt). Ort oder Ereignis des Topics zählen nur, wenn die Szene selbst Ort oder Ereignis nennt.
- **Lücke:** benötigte Einstellungen minus passende Medien. Wie viele davon schon Projektrechte haben (106), steht daneben. Der Render prüft die Rechte weiterhin selbst.

## Suche und Vorschläge

1. **Suchen je Lücke:** höchstens drei je Szene (Motiv; Motiv mit Ort; Ersatzbild-Variante), Szenen mit der größten Lücke zuerst, insgesamt höchstens 12 Suchen mit je 8 Treffern pro Anbieter.
2. **Anbieter:** alle aktiven Anbieter (098: NASA, Wikimedia Commons). Ein Fehler wird pro Suche und Anbieter gemeldet und stoppt die anderen nicht.
3. **Bewertung:** wie in 107, aber je Szene und nur mit den Treffern ihrer eigenen Suchen. Medien, die schon im Projekt sind, werden nicht noch einmal vorgeschlagen. Es bleiben höchstens 8 Vorschläge je Szene.
4. **Version:** Plan, Anbieterergebnisse und Vorschläge werden als nächste Version gespeichert:
   - Tabellen `scene_media_searches` und `scene_media_proposals`, append-only;
   - an Skriptfassung und Hash gebunden;
   - Audit `project.scene_media_search`.

   Ändert sich das Skript während der Suche, wird das Ergebnis abgewiesen.

## Studio-Schritt 4

- **Abschnitt „Media per scene“:** unter den Topic-Vorschlägen (107).
- **Ohne freigegebenes Skript:** Hinweis auf Schritt 5, keine Suche.
- **„Check scenes and search for gaps“ / „Check scenes again“:** erzeugt die nächste Version; frühere bleiben lesbar (`?version=n`).
- **Je Szene:** Abschnitt, Bildtyp, Motiv, Dauer, benötigte Einstellungen, passende Medien (davon mit Projektrechten) und „Covered“ oder „Gap: n more shots“.
- **Vorschlagskarten:** wie in 107, mit „In library“ und „Add to project“ (Import als `unreviewed`, Freigabe für das Projekt).
- **Veraltet:** Nach einer neuen Skriptfassung wird die Prüfung als veraltet markiert.
- **Sperre:** Ab „in review“ ist eine neue Prüfung gesperrt.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/scene-media[?version=n]` | neueste (oder bestimmte) Version mit Szenen, Vorschlägen, Versionsliste, `stale`, Skriptstand |
| `POST /api/v1/projects/<id>/scene-media` mit `{}` | prüft, sucht und speichert die nächste Version (201); 409 `script_not_approved`, `media_locked` |

## Prüfung

- **Core:** `scene-media-search-108` (Einstellungen, Abdeckung, Topic-Regel, Suchen, Bewertung je Szene).
- **DB:** `scene-media-108` (Freigabepflicht, Plan aus Skript und Projektmedien, Versionen, veraltet nach Skriptänderung, append-only, Audit, Sperre).
- **Browser:** `scripts/check-scene-media-108.mjs` (CI-Workflow 073):
  - Version 1 kommt von einem synthetischen Anbieter: Abdeckung, Lücke, Reihenfolge, Gründe, „Add to project“.
  - Ein zweites Projekt ohne Medien sucht gegen die echten Anbieter.
  - Dazu Veraltet-Anzeige, Schutzregeln, Sperre und axe WCAG 2.1 AA.

## Betrieb

Auf dem VPS braucht es Migration 0031 (siehe [deployment.md](../infra/deployment.md)). Die Suche läuft im Dienst `web`.
