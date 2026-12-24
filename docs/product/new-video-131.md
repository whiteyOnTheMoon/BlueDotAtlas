# 131 – Studio-Schritt 1 „New Video“

> **Geändert (24.12.2026, DEC-181, Roadmap 159):** „+ Create New Video“ ist jetzt ein einzelner Knopf. Er legt einen Entwurf an und öffnet den [geführten Wizard](../product/guided-wizard-159.md) bei der Themenwahl. Titel und Thema folgen dort; Sprache, Ziellänge und Notiz bleiben in der Expertenansicht (Schritt „New Video“) änderbar.


**Issue:** #155 · **Entscheidung:** DEC-162 · **Status:** zur Abnahme

## Zweck

Ein neues Video beginnt mit seinen Grunddaten: Arbeitstitel, Sprache, optionaler Ziellänge und einer Notiz. Die Anlage startet nichts Teures im Hintergrund. Schritt 1 zeigt außerdem, wo das Projekt im echten Lebenszyklus (130) steht.

## Anlage

„+ Create New Video“ auf dem Dashboard nimmt auf:

| Feld | Regel |
| --- | --- |
| Arbeitstitel | 1–160 Zeichen, Pflicht |
| Sprache des Films | English, German, French, Spanish, Italian, Portuguese, Dutch; Vorgabe English |
| Ziellänge | optional, 1–60 ganze Minuten |
| Notiz | optional, bis 2000 Zeichen |

In einer Transaktion entstehen das Projekt, die erste Fassung mit den sieben Schritten und die Projektbasis als Revision 1. Es entsteht kein Render-Job, kein Anbieteraufruf und kein Lebenszyklus-Übergang; das Projekt steht auf „Created“.

Das Projekt ist sofort auf seiner Seite und als Dashboard-Karte sichtbar und nach einem Reload unverändert vorhanden.

## Schritt 1 im Studio

- **Project basics:** Titel, Sprache, Ziellänge und Notiz bearbeiten. Jede Änderung ist eine neue Revision in `project_briefs` (append-only, Trigger) und wird auditiert (`project.brief_changed`). Der Titel bleibt am Projekt; die Studio-Überschrift folgt ohne Reload.
- **Konfliktschutz:** Eine Änderung nennt die Revision, auf der sie beruht. Ein zweites Fenster mit altem Stand bekommt 409 `brief_conflict`.
- **Sperre:** Ab „in review“, „approved“ oder „archived“ ist die Projektbasis gesperrt (409 `project_locked`).
- **Projektstufe:** die Stufe aus 130 mit Datum, Projektstatus, Gesundheit (veraltete Stufe mit vorgeschlagenem Rücksprung) und allen möglichen Übergängen. Gesperrte Übergänge stehen mit ihrem Grund da, z. B. „No topic is selected“. Rücksprung und Archiv brauchen eine Begründung (10–500 Zeichen). Die Knöpfe folgen nur der Serverprüfung, nicht der Bearbeitungssperre, damit Review und Abnahme bedienbar bleiben.
- **Verlauf:** alle Übergänge mit Begründung.

Projekte von vor 131 haben noch keine Revision; Schritt 1 zeigt die Vorgaben, bis jemand speichert.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `POST /api/v1/projects` mit `{ title, language?, targetMinutes?, note? }` | Projekt mit Projektbasis anlegen (201) |
| `GET /api/v1/projects/<id>/brief` | Projektbasis mit Revision und Sperrstatus |
| `POST /api/v1/projects/<id>/brief` mit `{ title, language, targetMinutes, note, expectedRevision }` | neue Revision (201) oder unverändert (200); 409 `brief_conflict`, `project_locked` |
| `GET/POST /api/v1/projects/<id>/lifecycle` | Lebenszyklus (130) |

## Prüfung

- **Core:** `project-brief-131` (Anlage mit Vorgaben, Feldregeln, Änderung mit Revision).
- **DB:** `project-brief-131` (Anlage in einer Transaktion ohne Job und Übergang, Vorgaben, Revision, Umbenennung, unveränderte Basis, Konflikt, append-only, Audit, Sperre).
- **E2E:** `scripts/check-project-brief-131.mjs` in Chrome: Anlage über das Dashboard, Sichtbarkeit, Reload, Änderung, Konflikt, Lebenszyklus mit Blocker und Übergang, Archiv mit Sperre, Eingabeprüfung, axe ohne schwere Verstöße.

## Grenzen

- Sprache und Ziellänge werden gespeichert und angezeigt, steuern Skript, Stimme und Render aber noch nicht. Die Skriptlänge folgt weiter aus dem Stoff (DEC-131/137); die Verknüpfung folgt mit 133–137.
- Die Schrittanforderung aus 070 („Topic in der ersten Zeile der Notizen“) bleibt unverändert.
- Auf dem VPS braucht es Migration `0035_project_brief_131`.
