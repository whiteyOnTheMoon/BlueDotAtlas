# 138 – Freigabe- und Rücksprunglogik (Dependency-Graph)

**Issue:** #162 · **Entscheidung:** DEC-169 · **Status:** zur Abnahme

## Zweck

Wird Topic, Skript, Stimme oder Medien geändert, sollen nur die Teile veralten, die davon abhängen. Vor einer Änderung, die eine kostenpflichtige Neuerzeugung (LLM, TTS) nach sich zieht, wird gewarnt. Eine veraltete Fassung wird nie als final angezeigt.

## Graph (`dependency-graph-138-v1`)

| Artefakt | hängt ab von | Neu erzeugen kostet |
| --- | --- | --- |
| Topic-Snapshot | – | – |
| Gliederung | Topic-Snapshot | LLM |
| Skript | Gliederung | LLM |
| Skriptfreigabe | Skript | – |
| Narration-Take | Skriptfreigabe | TTS |
| Stimmfreigabe | Narration-Take | – |
| Medienauswahl | Skriptfreigabe | – |
| Szenenplan | Stimmfreigabe, Medienauswahl | – |
| Render | Szenenplan | – |

Eine Änderung macht genau die nachgelagerten Artefakte ungültig:

| Änderung | wird ungültig | nicht betroffen |
| --- | --- | --- |
| Topic-Updates übernehmen | alles danach | – |
| Skript ändern | Skriptfreigabe, Take, Stimmfreigabe, Medienauswahl, Szenenplan, Render | Topic, Gliederung |
| Neuer Take / Stimmfreigabe | Stimmfreigabe, Szenenplan, Render | Skript, Medien |
| Medien ändern | Szenenplan, Render | Skript, Stimme |

## Bewertung

`GET /api/v1/projects/<id>/dependencies` liest für jedes Artefakt die echten Fakten aus der Datenbank:

- Bindung von Gliederung und Skript an den neuesten Snapshot (133). Ein Skript gilt auch dann als veraltet, wenn die Gliederung nach ihm neu entstand.
- Skriptfreigabe an Fassung und Hash (120).
- Fingerprint des Takes (120/126).
- Stimmfreigabe mit unverändertem Timing (129).
- Medienauswahl passend zur Skriptfassung, ohne zurückgezogene Medien; dokumentierte Fallbacks zählen als Medienstand (109/110).
- Gespeicherter Szenenplan gleich dem aktuellen (135).
- Neuester fertiger Render mit genau den aktuellen Eingaben: Szenenplan-Version und Hash, Take, Timing-Hash, freigegebene Skriptfassung.

Jedes Artefakt bekommt einen Zustand:

- **fehlt**
- **aktuell**
- **veraltet**, mit eigenem Grund oder dem vorgelagerten Artefakt, aus dem es stammt (`cause`).

`finalRender` ist nur wahr, wenn ein Render existiert und alles, wovon er abhängt, aktuell ist.

## Oberfläche

- **Schritte 3–6:** Panel „Dependencies“. Es nennt, was eine Änderung in diesem Schritt ungültig machen würde (nur Artefakte, die es schon gibt).
  - Bei Topic, Skript und Stimme warnt es vor der kostenpflichtigen Neuerzeugung, zum Beispiel „Paid regeneration: Script (LLM), Narration take (TTS)“.
  - Medienänderungen kosten nichts.
  - Die Kostenfreigabe über der Freigabegrenze (126) bleibt unverändert.
- **Schritt 7:** vollständige Liste aller neun Artefakte mit Zustand, Gründen und Link zum zuständigen Schritt.
- **Render-Panel:**
  - Ein fertiger Render heißt „Finished · current version“, wenn er aktuell ist.
  - Sonst heißt er „Finished · outdated“, mit dem Hinweis „Out of date – not the final version.“ und den Gründen. Der Player heißt dann „Outdated render (not final)“, der Download „Download outdated MP4“.
  - Frühere veraltete Renders tragen „(outdated)“.
- Wird ein Eingang zurückgesetzt (zum Beispiel derselbe Fallback oder derselbe Take wieder freigegeben), ist derselbe Render wieder aktuell. Die Prüfung vergleicht Hashes, keine Zeitstempel.

## Prüfung

- Core: `packages/core/tests/dependency-graph-138.test.mjs`. Geprüft werden Azyklizität, Invalidierung je Änderung, Kostenwarnungen und die Bewertung mit Ursachen.
- E2E: `scripts/check-dependencies-138.mjs` gegen den Produktionsbuild:
  - finaler Render;
  - Medienänderung (Fallback zurückgezogen und wiederhergestellt);
  - Stimmänderung (Freigabe widerrufen und erneut erteilt);
  - Skriptänderung;
  - Kostenhinweise in den Schritten 4–6;
  - Guards, axe, 390 px.

## Grenzen

- Die Warnung erscheint als Hinweis im Schritt, nicht als Bestätigungsdialog. Bezahlte Läufe über der Freigabegrenze fragen weiterhin vorher (126).
- Der Projekt-Lebenszyklus (130) bleibt unverändert.
