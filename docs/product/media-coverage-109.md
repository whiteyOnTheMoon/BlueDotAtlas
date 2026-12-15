# 109 – Medienabdeckung und Wiederholungen

**Issue:** #133 · **Entscheidung:** DEC-159 · **Status:** zur Abnahme

## Zweck

Vor dem Rendern soll sichtbar sein, wo Footage fehlt, zu kurz oder zu schwach ist und wo dasselbe Material mehrfach vorkommt. Wer eine Lücke bewusst anders füllt, dokumentiert das als Fallback.

## MediaCoverage-Report

Der Report `media-coverage-109-v1` wird bei jedem Aufruf aus der freigegebenen Skriptfassung (120), dem Szenenplan aus 108 und den Projektmedien mit ihren Rechten (104/106) berechnet. Er wird nicht gespeichert.

Je Szene zeigt er:

- **Bedarf:** Dauer, Einstellungslänge nach Tempo (ruhig 8 s, mittel 6 s, schnell 4 s) und die Zahl der benötigten Einstellungen.
- **Passende Medien:** Titel, Typ und Länge, dazu die Sekunden, die sie zusammen füllen (Video nach Länge, Standbild je eine Einstellung).
- **Qualitätsprobleme je Medium:**
  - unter 1280×720;
  - Hochformat;
  - Clip kürzer als eine Einstellung;
  - Projektrechte offen oder gesperrt.
- **Wiederholungen:** Medien, die auch zu anderen Szenen passen.
- **Doppelte Dateien:** verschiedene Bibliothekseinträge mit derselben SHA-256.
- **Status:**
  - „Covered“;
  - „Gap“ (weniger passende Medien als Einstellungen);
  - „Fallback documented“;
  - „Built by the renderer“ (Karte, Diagramm, Chart, Timeline);
  - „No visual intent“.

Warnungen (zu wenig Sekunden, Qualität, Rechte, Wiederholungen, Duplikate) sind Hinweise. Nur eine Lücke ohne dokumentierten Fallback blockiert.

## Vor dem Rendern

- Die Render-Checkliste (Schritt 7) nennt „n scenes lack footage and has no documented fallback“ mit Link zu Schritt 4 (Code `media_coverage_gap`).
- Ohne freigegebenes Skript gibt es keinen Report und keinen Blocker; Schritt 4 erklärt das.

## Bewusste Fallbacks

- Für eine Szene mit Lücke wählt der Betreiber in Schritt 4 einen Fallback und begründet ihn (10–500 Zeichen):
  - Szenenvariante aus dem Skript;
  - vom Renderer gebautes Standbild oder Grafik;
  - bewusste Wiederholung eines Clips der Szene;
  - weniger, längere Einstellungen.
- Ein Fallback kann zurückgezogen werden.
- Jede Notiz ist eine neue Revision in `media_coverage_fallbacks` (append-only, Trigger), mit Skriptfassung, und wird auditiert (`project.media_coverage_fallback`).
- Ein Fallback gilt nur für das Motiv, für das er geschrieben wurde. Ändert eine neue Skriptfassung das Motiv der Szene, wird er als veraltet angezeigt und die Lücke blockiert wieder.
- Ab „in review“ gesperrt.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/media-coverage` | Report (oder `available: false` mit Grund) |
| `POST /api/v1/projects/<id>/media-coverage` mit `{ segmentId, kind, reason }` | Fallback dokumentieren oder (`withdrawn`) zurückziehen (201); 409 `script_not_approved`, `scene_not_searchable`, `media_locked` |

## Prüfung

- **Core:** `media-coverage-109` (Qualitätsprobleme, Abdeckung, Länge, Wiederholungen, Duplikate, Fallback-Regeln, Eingabeprüfung); `gating` mit dem neuen Blocker.
- **DB:** `media-coverage-109` (ohne Skript, Lücke, Abdeckung mit Warnungen, Blocker in der Studio-Bereitschaft, Fallback, Rückzug, veralteter Fallback, append-only, Audit, Sperre).
- **Browser:** `scripts/check-media-coverage-109.mjs` (CI-Workflow 073): Lücke in Schritt 4 und in der Checkliste, Warnungen, Fallback im UI, Rückzug, neues Motiv, Schutzregeln, Sperre, axe WCAG 2.1 AA.

## Nebenbefund

„Add to project“ (107/108) las bei einer schon vorhandenen Bibliotheksdatei die ID aus dem falschen Feld der Fehlerantwort. Behoben: Die ID kommt jetzt aus `error.details.field`.

## Betrieb

Auf dem VPS braucht es Migration 0032 (siehe [deployment.md](../infra/deployment.md)).
