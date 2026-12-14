# 107 – Topic-basierte erste Mediensuche

**Issue:** #131 · **Entscheidung:** DEC-157 · **Status:** zur Abnahme

## Zweck

Sobald ein Topic gewählt ist, soll Schritt 4 passende Aufnahmen vorschlagen, bevor es Skriptszenen gibt. Die Suche hängt nur am eingefrorenen Topic (TopicSnapshot, 095), ist nachvollziehbar und wird je Lauf als Version gespeichert.

## Suchplan

Der Plan `initial-search-107-v1` wird aus dem neuesten Snapshot abgeleitet. Gleicher Snapshot ergibt immer denselben Plan.

| Baustein | Quelle | Beispiel („Tropical cyclone Talia“, Jamaika) |
| --- | --- | --- |
| Stichwörter | Titel ohne Füllwörter, Namen zuerst | `Talia`, `Tropical`, `cyclone` |
| Ereignis | Ereigniswort in Titel oder Bildideen, als Suchbegriff | `hurricane` |
| Ort | erster Ort des Topics (088) | `Jamaica` |
| Zeitfenster | Jahre der Chronologie | 2026 |
| Visueller Bedarf | Footage-Idee des Briefs (Satellitenbilder) | `hurricane satellite` |

Daraus entstehen höchstens 6 Suchen, zum Beispiel `Talia Tropical cyclone`, `hurricane Jamaica`, `hurricane satellite`, `hurricane` (nur Video), `Jamaica from space` (nur Bild) und `Talia Jamaica`.

## Ablauf

1. **Plan:** Er entsteht aus dem neuesten Snapshot des gewählten Topics.
2. **Suche:** Jede Suche läuft gegen alle aktiven Anbieter (098: NASA, Wikimedia Commons), je zwei Suchen gleichzeitig, je Suche höchstens 12 Treffer pro Anbieter. Ein Fehler wird pro Suche und Anbieter gemeldet und stoppt die anderen nicht.
3. **Bewertung:** Treffer werden je Anbieter-ID zusammengeführt und mit 0–100 Punkten bewertet. Sichtbare Gründe:
   - mehrere Suchen
   - Stichwörter
   - Ort
   - Ereignis (auch Synonyme wie „cyclone“)
   - Full HD/HD oder niedrige Auflösung
   - Quer- oder Hochformat
   - innerhalb oder außerhalb des Zeitfensters
   - Bewegtbild

   Es bleiben höchstens 40 Vorschläge.
4. **Version:** Plan (mit SHA-256), Anbieterergebnisse und Vorschläge werden als nächste Version gespeichert:
   - Tabellen `media_search_runs` und `media_search_results`, append-only;
   - an Topic und Snapshot-Version gebunden;
   - Audit `project.media_search`.

   Ein Plan aus einer älteren Snapshot-Version wird abgewiesen (409 `search_stale`).

## Studio-Schritt 4

- **Erste Suche:** Beim ersten Besuch nach der Topic-Auswahl startet die Suche automatisch.
- **Kopfzeile:** Sie zeigt Version, Snapshot, Ort, Ereignis, Jahr und die Suchbegriffe; fehlgeschlagene Anbieter werden benannt.
- **Vorschlagskarten:** Vorschau, Titel, Anbieter, Auflösung, Jahr, Passung mit Gründen und Link zur Quellseite. Bereits vorhandene Dateien sind mit „In library“ markiert.
- **„Add to project“:** importiert die Datei (Rechte `unreviewed`, 099/101) und gibt sie für das Projekt frei (104). Die Rechteprüfung folgt in 106.
- **„Search again“:** erzeugt die nächste Version, frühere bleiben lesbar (`?version=n`).
- **Veraltet:** Nach einer Topic-Aktualisierung (095) wird die Suche als veraltet markiert.
- **Sperre:** Ab „in review“ ist eine neue Suche gesperrt.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/media-suggestions[?version=n]` | neueste (oder bestimmte) Version mit Vorschlägen, Versionsliste, `stale` |
| `POST /api/v1/projects/<id>/media-suggestions` mit `{}` | plant, sucht und speichert die nächste Version (201); 409 `no_topic`, `search_stale`, `media_locked` |

## Prüfung

- **Core:** `media-initial-search-107` (Stichwörter, Ereignis, Plan, Bewertung).
- **Providers:** `initial-search-107` (Zusammenführen, Fehler pro Suche).
- **DB:** `media-search-107` (Snapshot-Bindung, Versionen, Bibliotheksmarke, append-only, Audit, Sperre).
- **Browser:** `scripts/check-media-suggestions-107.mjs` (CI-Workflow 073):
  - Version 1 kommt von einem synthetischen Anbieter: Suchbegriffe, Reihenfolge, Gründe, „Add to project“.
  - „Search again“ und die automatische erste Suche laufen gegen die echten Anbieter.
  - Dazu Schutzregeln, Sperre und axe WCAG 2.1 AA.

## Betrieb

Auf dem VPS braucht es Migration 0030 (siehe [deployment.md](../infra/deployment.md)). Die Suche läuft im Dienst `web`, der die Anbieter schon für 099/101 erreicht.
