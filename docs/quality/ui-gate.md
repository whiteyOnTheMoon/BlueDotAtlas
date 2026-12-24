# UI-Gate mit Demo-Projekt (Roadmap 074)

> **Geändert (24.12.2026, DEC-181, Roadmap 159):** „+ Create New Video“ ist jetzt ein einzelner Knopf. Er legt einen Entwurf an und öffnet den [geführten Wizard](../product/guided-wizard-159.md) bei der Themenwahl. Titel und Thema folgen dort; Sprache, Ziellänge und Notiz bleiben in der Expertenansicht (Schritt „New Video“) änderbar.


Stand: 13.12.2026 · DEC-105 · Issue [#98](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/98)

Abnahme: Alle sichtbaren Kernansichten reagieren zuverlässig, und der Veröffentlichungsstatus bleibt korrekt.

## Ablauf

Skript: `scripts/check-ui-gate-074.mjs`. Es läuft in der CI im Workflow `render-queue-046-check.yml` nach dem 066-Test, mit echtem Next.js-Produktionsserver, PostgreSQL 16, isoliertem privatem Speicher und Chrome. Ein gespeichertes Demo-Projekt („Demo 074: Pacific hurricane season 2026“) durchläuft alle Kernansichten:

| # | Ansicht | Geprüft |
| --- | --- | --- |
| 1 | Dashboard | „+ Create New Video“ legt genau einen Entwurf an, 0 Render-Jobs |
| 2 | Studio (069–072) | Start mit 17 offenen Punkten. Alle 7 Schritte werden in der Oberfläche ausgefüllt (Autosave) und eingereicht; danach nennt die Checkliste nur noch die 3 fehlenden Freigaben |
| 3 | Studio, Freigaben erteilt | Checkliste leer („nothing is missing“), „Start render“ bleibt gesperrt. Das Studio startet nie einen Render |
| 4 | Dashboard-Karte nach Render | Freigabestufe „Render approved“ und Rendertempo |
| 5 | Renderansicht `/admin/projects/<id>/video` | privater Player lädt die Datei; Status „unpublished · not public“ |
| 6 | Öffentliche Freigabe (067) | bei `ready`: `/videos/<slug>` 404 und nicht auf `/`. Nach `publishVideo`: auf `/` gelistet, Detailseite 200, Admin zeigt „published · publicly visible“, Karte „Published“ |
| 7 | Rückzug | nach `withdrawVideo` sofort weg von `/` und `/videos/<slug>`; Admin wieder „unpublished“ |
| 8 | Fehlzugriff (wie 064) | 7 Admin-Seiten des Demo-Projekts leiten anonym und mit gefälschtem Cookie zum Login um. 4 APIs und PATCH antworten 401. Keine Demo-Daten im Antworttext |

Während des Laufs dürfen keine JavaScript-Fehler und keine unerwarteten Dialoge auftreten.

### Bewusste Abkürzungen

Zwei Schritte haben noch keine Admin-Oberfläche. Das Skript erledigt sie direkt über Datenbank und Dienst:

- **Freigaben** (`approvals`) setzt das Skript direkt in der Datenbank.
- **Veröffentlichung** läuft über den Dienst aus 067 (`updateVideoMetadata`, `markVideoReady`, `publishVideo`, `withdrawVideo`). Die Veröffentlichung im Admin folgt mit M12.

Der Render ist ein synthetisches 4-s-Testbild aus FFmpeg mit derselben Manifest-Kennung wie der 046-Queue-Render. Es wird kein echter Film gerendert, und es fallen keine Kosten an.

## Gefunden und behoben

- **Falscher Veröffentlichungsstatus in der Renderansicht.**
  - Die Admin-API (`GET /api/v1/projects/:id/videos`) lieferte fest `published: false`, und die Vorschau zeigte fest „unpublished“. Ein veröffentlichter Film wäre im Admin also als unveröffentlicht erschienen.
  - Jetzt gilt `published = status 'published' AND published_at <= now()`. Das ist dieselbe Regel wie für die öffentliche Seite.
  - Die Vorschau zeigt „published · publicly visible“ bzw. „unpublished · not public“ (`data-publication`).
  - Der Einleitungstext behauptet nicht mehr pauschal „unpublished“.
- **Leer- und Fehlerzustände der Renderansicht** nutzen jetzt die Bibliothek aus 072: „No rendered video yet“ mit Link zur Projektseite, Ladefehler mit „Try again“, fehlende Datei als `missing_media`.

## Ergebnis

Lokal (Chromium) und in der CI (Chrome): **PASS**, alle 8 Prüfungen. Damit sind die M05-Aufgaben 064–074 umgesetzt; offen ist die Betreiberabnahme.
