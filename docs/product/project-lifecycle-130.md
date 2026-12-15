# 130 – Projekt-Zustandsautomat

**Issue:** #154 · **Entscheidung:** DEC-161 · **Status:** zur Abnahme

## Zweck

Ein Projekt soll nur die Wege gehen können, die der Produktionsablauf vorsieht. Ein unzulässiger Sprung wie von „Topic gewählt“ direkt zu „Publish“ wird auf dem Server abgewiesen, nicht nur in der Oberfläche.

## Stufen

| Stufe | Bedeutung | Voraussetzung (kumulativ) |
| --- | --- | --- |
| `created` | Projekt angelegt | – |
| `topic_selected` | Thema gewählt | Topic oder TopicSnapshot (094/095) |
| `script_approved` | Skript freigegeben | aktuelle Skriptfreigabe (120) |
| `voice_approved` | Vertonung freigegeben | aktuelle Vertonungsfreigabe (129) |
| `media_ready` | Medien bereit | keine Lücke ohne Fallback (109), keine offenen oder gesperrten Projektrechte (106) |
| `rendering` | Render läuft | letzter Render-Job wartet oder läuft |
| `render_failed` | Render fehlgeschlagen | letzter Render-Job fehlgeschlagen oder abgebrochen |
| `rendered` | Film gerendert | letzter Render-Job erfolgreich, Video mit fertiger Datei |
| `in_review` | in Prüfung | wie `rendered` |
| `approved` | abgenommen | wie `rendered` |
| `published` | veröffentlicht | dazu ein Video im Status „ready“ |
| `archived` | archiviert | – |

## Erlaubte Übergänge

- **Vorwärts:** genau eine Stufe weiter; aus `rendering` nach `rendered` oder `render_failed`.
- **Wiederholung:** `render_failed` → `rendering`, sobald ein neuer Render-Job wartet.
- **Rücksprung:** auf eine frühere Arbeitsstufe (`topic_selected` bis `media_ready`), z. B. bei Änderungswünschen im Review oder nach einem Render-Fehler. Er braucht eine Begründung (10–500 Zeichen). Auch die Zielstufe muss ihre Voraussetzungen erfüllen.
- **Rückzug:** `published` kann nur zurück nach `approved`.
- **Archiv:** von jeder Stufe mit Begründung; `archived` ist endgültig.

Alles andere wird mit 409 `transition_refused` und dem Blocker `transition_not_allowed` abgewiesen.

## Fakten und Gesundheit

- Die Voraussetzungen liest der Server bei jedem Aufruf aus der Datenbank. Der Client kann nichts behaupten.
- Fällt eine Voraussetzung der aktuellen Stufe später weg (z. B. das Skript wurde nach der Freigabe geändert), zeigt GET die Stufe als `stale`. Die Antwort nennt den Grund und die letzte Arbeitsstufe, die noch gilt, als vorgeschlagenen Rücksprung.

## Protokoll und Schutz

- Jeder Übergang ist ein Ereignis in `project_lifecycle_events` (append-only, Trigger). Es enthält Von, Nach, Art (`forward`, `back`, `retry`, `archive`), die Begründung und die Fakten zum Zeitpunkt.
- Jeder Übergang wird auditiert (`project.lifecycle_moved`).
- Ein Übergang nennt die Stufe, von der er ausgeht (`expectedStage`). Hat sich die Stufe inzwischen geändert, antwortet der Server mit 409 `lifecycle_conflict` und nennt die aktuelle Stufe.
- Der grobe Projektstatus aus 023, der die Bearbeitungssperren steuert, folgt in derselben Transaktion:
  - `created` → draft;
  - Arbeits- und Renderstufen → in_progress;
  - `in_review` → in_review;
  - `approved` und `published` → approved;
  - `archived` → archived.

  Ein Rücksprung aus dem Review hebt die Sperren also wieder auf.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/lifecycle` | Stufe, Fakten, Gesundheit, mögliche Übergänge mit Blockern, Verlauf |
| `POST /api/v1/projects/<id>/lifecycle` mit `{ to, expectedStage, reason? }` | Übergang (201); 409 `transition_refused` mit `details.blockers`, 409 `lifecycle_conflict`; 400 mit Feld |

## Prüfung

- **Core:** `project-lifecycle-130` (Sprungverbot, kumulative Voraussetzungen, Rücksprung, Wiederholung, Archiv, Gesundheit, Statusabbildung, Eingabeprüfung).
- **DB:** `project-lifecycle-130` (Topic fehlt, Abnahmefall, Skriptfreigabe, Konflikt, veraltete Stufe, Rücksprung, Archiv, append-only, Audit).
- **E2E:** `scripts/check-project-lifecycle-130.mjs` über HTTP gegen den echten Server, im Workflow 073.

## Grenzen

- Die Veröffentlichung eines Videos (`publishVideo`, 067) prüft den Lebenszyklus noch nicht; das verbindet 140 mit dem Freigabeknopf.
- Die Oberfläche im Studio folgt mit 131.
- Auf dem VPS braucht es Migration `0034_project_lifecycle_130`. Bestehende Projekte starten als `created`, archivierte als `archived`.
