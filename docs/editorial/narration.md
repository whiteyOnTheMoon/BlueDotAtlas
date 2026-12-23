# Beleggebundene Sprechertexte (Roadmap 115)

Stand: 13.12.2026 · DEC-135 · Issue [#139](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/139) · Code: `@bluedotatlas/core/narration`, API `POST /api/v1/projects/<id>/script/generate`

Der Skriptentwurf (die Roadmap nennt ihn „script-draft.v1“) ist eine `script.v1`-Version mit Herkunft `generated` (112). Er entsteht **nur** aus einer geprüften Gliederung (114, `checkOk`) und den Fakten des eingefrorenen Briefs.

## Generierung

- **Prompt `script.draft` 1.1 (113, Länge seit DEC-179):**
  - Nur gesprochener Text.
  - Nur die gegebenen Fakten, jeweils mit claimId.
  - Keine neuen Zahlen, Daten, Orte, Namen oder Ursachen.
  - Offene Fragen klingen offen.
  - Ein packender Hook ohne Übertreibung.
  - Das Fazit bringt keine neuen Fakten.
  - Jedes Kapitel hat eine Zielwortzahl (`targetWords`, mindestens 85 % davon). Die Länge entsteht durch Erklären, nicht durch neue Fakten: was ein Fakt bedeutet, wie die Fakten zusammenhängen (Ursache, Wirkung, Folge), eine Überleitung zum vorigen Kapitel und allgemeines Hintergrundwissen ohne neue Zahlen, Daten, Namen oder Orte. 2–6 Segmente mit je 2–4 Sätzen pro Kapitel.
- **Eingabe:** die Gliederung und **nur die darin geplanten Claims**, dazu je Kapitel `targetWords` und die Ziellänge des Films.
- **Zielwortzahl (DEC-179):** `chapterBudgets` nimmt die Abschnittsbudgets der Vorlage (111) aus den Punkten der Gliederung und verteilt sie auf die Kapitel eines Abschnitts nach ihren Punkten. Der Film wird so lang, wie sein Material trägt, nie länger.
- **Erweitern (DEC-179):** Kapitel unter 75 % ihres Budgets gelten als kurz (`shortSections`, im Lese-Endpunkt als `short`). „Write script with AI“ schreibt sie nach dem Entwurf einzeln mit dem Prompt `script.expand` 1.0 neu: dieselben Fakten, ausführlicher erklärt, angeschlossen an das vorige und das nächste Kapitel. Eine Anfrage pro Szene (Zweck `script_expand`).
- **Antwort:** Sie wird kapitelweise streng in `script.v1` übersetzt. Regie im Text oder fehlende Kapitel ergeben `422`; nichts wird „repariert“. Belegreferenzen auf offene Fragen werden als `uncertainty` markiert.
- **Rückverfolgbarkeit:** Die Version verweist auf ihre Generierung (Prompt, Modellversion, Eingabe, Kosten).

## Prüfung (`checkNarration`, deterministisch)

Jedes Segment wird gegen die Claims geprüft, die es zitiert.

| Befund | Schwere | Regel |
| --- | --- | --- |
| `unsupported_number` | Problem | Eine Zahl ≥ 3 (Ziffern oder ausgeschrieben, z. B. „one hundred“) steht in keinem Claim des Briefs. |
| `unsupported_month` | Problem | Ein Monatsname als Datum steht in keinem Claim des Briefs. |
| `number_from_other_claim` | Warnung | Zahl oder Monat steht im Brief, aber nicht in den zitierten Claims (falsche Zuordnung). |
| `unknown_claim` | Problem | Das Segment zitiert einen Claim, der nicht im Brief steht. |
| `claim_not_in_outline` | Warnung | Der Claim ist in der Gliederung nicht geplant. |
| `unsourced_fact` | Problem / Warnung | Zahl oder Datum ohne Beleg ist ein Problem. Ein Tatsachensatz ohne Beleg ist eine Warnung (außer im Fazit). |
| `uncertainty_not_marked` | Problem | Eine offene Frage wird ohne Einschränkung („may“, „not yet known“ …) wie eine Tatsache formuliert. |
| `exaggeration` | Warnung | Ein Wort wie „unprecedented“, „catastrophic“, „worst ever“ oder „record-breaking“, das die zitierten Claims nicht enthalten. |

**Folge:** Abschnitte mit einem Problem werden als `needs_review` gespeichert und in `check.sectionsToRevise` genannt. Alle anderen Abschnitte bleiben unverändert. Die Notiz der Version nennt die Zahl der zu überarbeitenden Abschnitte. `GET /api/v1/projects/<id>/script` liefert die Prüfung zur neuesten Version mit.

Eine automatische zweite (bezahlte) Überarbeitungsrunde gibt es bewusst nicht. Überarbeitet wird im Editor oder per abschnittsweiser Neugenerierung (119). Die ausführliche Faktenprüfung mit Einheiten, Dubletten, Widersprüchen und gespeicherten Review-Entscheidungen folgt mit 118.

## Grenzen

- Zahlen 0–2 gelten als unkritisch („one of many“, „two days“).
- Einheiten werden erst mit 118 verglichen: „100 km/h“ und „100 mph“ zählen hier noch gleich.
- Monatsnamen werden nur großgeschrieben erkannt, damit „may“ als Verb nicht zählt.

## Nachweise

- `packages/core/tests/narration-115.test.mjs`
- `scripts/check-script-115.mjs`: Produktions-Build mit lokalem Gemini-Stellvertreter, kein Netz, keine Kosten. Geprüft wird:
  - Ein treuer Entwurf besteht.
  - Eine falsche Zahl (150 statt 100) und ein erfundener Monat (Juni) werden markiert; nur diese Abschnitte gehen in die Revision.
  - Eine als Tatsache formulierte offene Frage und eine unbelegte Zahl werden erkannt.
