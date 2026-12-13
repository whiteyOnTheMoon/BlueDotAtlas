# 094 – Discover Topics (Studio-Schritt 3)

Stand: 13.12.2026 · DEC-125 · Issue [#118](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/118)

Abnahme: Ein Topic kann geöffnet, verglichen und verbindlich dem Projekt zugewiesen werden.

## Oberfläche

Studio-Schritt 3 (`/admin/projects/<id>/studio/discover-topics`) zeigt unter dem Notizfeld den Bereich **Topic suggestions**. Die Oberfläche ist englisch wie das übrige Studio.

**Topic-Karten** enthalten:
- **Titel** (Cluster-Label aus 086);
- **Summary**: Zahl der Meldungen, unabhängige Ursprünge, letzte Meldung, Leitmeldung;
- **Kategorien und Ort** (088);
- **Quellfamilien**: eine je unabhängigem Ursprung (087), benannt nach der Institution (NASA, NOAA …), sonst nach der Quelle der Originalmeldung;
- **Eignung** (Scorecard 089);
- **Ampel** mit ausgeschriebenem Text (siehe unten);
- **„Select Topic“**.

**Filter**: Kategorie und Sortierung (Eignung oder Aktualität), serverseitig über die Topic-API. Angezeigt werden zuerst 12 Topics, dazu „Show more topics“.

**Details**: „Open details“ klappt auf (`aria-expanded`) und zeigt:
- alle Teilwerte der Scorecard mit Begründung;
- Warnungen;
- die Meldungen mit Originallink;
- den Hinweis, dass die Bewertung kein Wahrheitswert ist;
- den Link zum Research Brief (093).

**Vergleich**: Bis zu drei Topics lassen sich über die Checkbox „Compare“ markieren. Eine Tabelle stellt sie gegenüber:
- Eignung, Ampel, Kategorie, Ort, Meldungen, unabhängige Ursprünge, Quellfamilien, letzte Meldung, jeder Scorecard-Teilwert, Warnungen;
- der höchste Wert ist markiert (▲ und Text für Screenreader);
- ethische Sensibilität wird nie als „besser“ markiert.

**Auswahl**: „Select Topic“ weist das Topic verbindlich zu. Der Auswahlbereich nennt das gewählte Topic seit dem Auswahltag, mit Link zum Research Brief und „Clear selection“. Ist das Projekt *in review*, *approved* oder *archived*, sind die Knöpfe gesperrt und eine Begründung wird angezeigt.

## Ampel (`@bluedotatlas/core/discover`, `discover-094-v1`)

| Ampel | Text | Regel |
| --- | --- | --- |
| rot | Not yet | Empfehlung *weak* oder Warnung „nur ein Ursprung“ |
| gelb | Check first | Empfehlung *possible* oder eine Warnung (z. B. Personenschaden, fehlende Primärquelle) |
| grün | Go | Empfehlung *strong* ohne offene Warnung |

Sensibilität (Personenschaden, laufende Katastrophe) schließt ein Thema nicht aus, verlangt aber Sorgfalt, also gelb. Wie die Scorecard ist die Ampel eine redaktionelle Hilfe, kein Wahrheitswert.

## Daten und API

- Migration `0013_project_topic_094` ergänzt in `video_projects`:
  - `topic_key` (stabiler Cluster-Schlüssel);
  - `topic_label` (Label zum Zeitpunkt der Auswahl);
  - `topic_selected_at`.
- Der CHECK `video_projects_topic` verlangt: alle drei Felder leer oder alle drei gesetzt, mit gültigem Schlüssel.
- `GET /api/v1/projects/<id>/topic` liefert die Auswahl, das Topic in seinem aktuellen Stand, `missing` (das Topic existiert nach einem Neuaufbau nicht mehr) und `locked`.
- `PUT /api/v1/projects/<id>/topic` mit `{ "topicKey": "c-<uuid>" | null }` weist zu oder hebt die Zuweisung auf:
  - nur Admin, nur same-origin;
  - unbekanntes Topic: 404 `topic_not_found`;
  - gesperrter Status: 409 `topic_locked`;
  - jede Änderung schreibt ein Audit-Ereignis `project.topic_selected` bzw. `project.topic_cleared` mit vorherigem und neuem Schlüssel sowie Label und Eignung;
  - dieselbe Auswahl erneut ändert nichts.
- 095 friert das gewählte Topic als Snapshot ein.

## Prüfung

- Core: `packages/core/tests/discover-094.test.mjs` (Ampel, Vergleich, Quellfamilien).
- DB: `packages/db/tests/project-topic-094.integration.test.ts` (Zuweisung, Audit, unbekanntes Topic, CHECK, Sperre in Review, verschwundenes Topic).
- Browser: `scripts/check-discover-094.mjs` gegen den Produktions-Build (CI-Workflow `ui-review-073-check`). Ablauf:
  - Karten mit allen Angaben; das dünne Ein-Ursprung-Topic steht auf „Not yet“; der Kategoriefilter funktioniert.
  - Details und Vergleich werden nur per Tastatur bedient. Die Zuweisung bleibt nach dem Neuladen erhalten, mit genau einem Audit-Ereignis.
  - axe WCAG 2.1 AA ohne ernste Verstöße.
  - In Review ist der Knopf gesperrt, die API antwortet 409. Schutzprüfungen: 401, 400, 403, 404, 405.

## Grenzen

- Das Topic gehört zum Projekt; einen Ortsfilter in der Oberfläche gibt es noch nicht (die API kann `place=`).
- Auf dem VPS erst mit Migration 0013 (zusammen mit 0005–0012 freigabepflichtig). Keine Kosten.
