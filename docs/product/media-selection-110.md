# 110 – Automatische Vorauswahl und manuelle Überschreibungen

**Issue:** #134 · **Entscheidung:** DEC-160 · **Status:** zur Abnahme

## Zweck

Das System schlägt je Szene passende Medien vor und weist sie vorläufig zu. Der Betreiber behält die Kontrolle: Was er von Hand gewählt oder bestätigt hat, überschreibt eine spätere Automatik nie.

## Bewertung je Szene

Grundlage sind die freigegebene Skriptfassung (120), der Szenenplan aus 108 und die Projektmedien mit ihren Rechten (104/106). Die Bewertung `media-selection-110-v1` zeigt höchstens 24 Optionen je Szene, jede mit Begründung:

- **Motiv (0–50):** Anteil der Stichwörter des Szenenmotivs im Titel; ein Treffer im Sinne von 108 zählt mindestens 35.
- **Qualität:**
  - Full HD 15, HD 10, darunter 0;
  - Querformat 5;
  - Clip lang genug für eine Einstellung 10;
  - Standbild 10.
- **Rechte (106):** freigegeben 20, offen 5; gesperrte Medien sind nicht verwendbar und können nicht zugewiesen werden.

Favoriten stehen oben, danach nach Punktzahl.

## Vorauswahl

- „Preselect media“ weist je Szene die besten verwendbaren, nicht abgelehnten Treffer (oder Favoriten) bis zur Zahl der benötigten Einstellungen zu.
- Bestätigte Szenen und von Hand geänderte Szenen bleiben unverändert, auch wenn später ein besseres Medium dazukommt.
- Ändert sich nichts, entsteht keine neue Version („nothing to change“).

## Manuelle Überschreibungen

In Schritt 4 („Media selection per scene“) kann der Betreiber je Medium:

- zuweisen oder die Zuweisung lösen;
- ablehnen (die Vorauswahl nimmt es nie wieder) oder die Ablehnung zurücknehmen;
- favorisieren.

Mit „Selection confirmed“ wird die Szene bestätigt. Jede Änderung macht die Szene zu „chosen by hand“.

## Versionen und Schutz

- Jede Änderung ist eine neue Version in `media_selection_versions` (append-only, Trigger) mit Skriptfassung, Skript-Hash, Herkunft (`auto`/`manual`) und den geänderten Szenen.
- Jede Änderung wird auditiert (`project.media_selection`).
- Änderungen nennen die Version, auf der sie beruhen (`expectedVersion`); eine Änderung auf einer veralteten Version wird mit 409 `selection_conflict` abgewiesen statt zu überschreiben.
- Gehört die Auswahl zu einer älteren Skriptfassung, wird sie als veraltet angezeigt.
- Ab „in review“ gesperrt (409 `media_locked`).

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/media-selection[?version=n]` | Auswahl, Optionen mit Begründung, Versionen (oder `available: false` mit Grund) |
| `POST /api/v1/projects/<id>/media-selection` mit `{}` | Vorauswahl (201 neue Version, 200 nichts zu ändern) |
| `POST /api/v1/projects/<id>/media-selection/scene` mit `{ segmentId, assigned, rejected, favorites, confirmed, expectedVersion }` | Szene von Hand setzen (201); 409 `script_not_approved`, `scene_not_searchable`, `selection_conflict`, `selection_invalid`, `media_locked` |

## Prüfung

- **Core:** `media-selection-110` (Bewertung, Vorauswahl schützt manuelle und bestätigte Szenen, Eingabeprüfung).
- **DB:** `media-selection-110` (ohne Skript, Vorauswahl, gesperrte Rechte, manuelle Änderung, Konflikt, veraltete Auswahl, append-only, Audit, Sperre).
- **E2E:** `scripts/check-media-selection-110.mjs` (Begründungen in der Oberfläche, ablehnen, favorisieren, zuweisen, bestätigen, erneute Vorauswahl ohne Überschreiben, Konflikt, Eingabeprüfung, axe ohne schwere Verstöße).

## Grenzen

- Die Bewertung beruht auf Titel-Stichwörtern und Metadaten, nicht auf Bildinhalt; sie ersetzt keine Sichtung.
- Der Renderer liest die Auswahl noch nicht; das folgt mit M11.
- Auf dem VPS braucht es Migration `0033_media_selection_110`.
