# Gliederung aus dem Research Brief – `outline.v1` (Roadmap 114)

Stand: 13.12.2026 · DEC-134 · Issue [#138](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/138) · Code: `@bluedotatlas/core/outline`, Tabelle `script_outlines` (Migration 0018), API `/api/v1/projects/<id>/outline`

Vor dem eigentlichen Skript (115) entsteht eine **Story-Outline**. Sie basiert auf dem eingefrorenen TopicSnapshot (095) und dessen Research Brief (093).

## Aufbau eines Kapitels

| Feld | Bedeutung |
| --- | --- |
| `section` | Abschnitt des Templates (111): hook, context, event, science, consequences, conclusion |
| `title`, `purpose`, `thesis` | Titel, Zweck für die Zuschauer, die eine Aussage des Kapitels |
| `claimIds` | Geprüfte Fakten oder offene Fragen des Briefs, auf denen das Kapitel beruht |
| `keyPoints` | Kernaussagen in Stichpunkten |
| `visualOptions` | Bildmöglichkeiten (map, chart, timeline, dataset, footage, diagram), optional mit Claim |

Das Dokument trägt außerdem `projectId`, `title`, `basedOn {snapshotVersion, snapshotHash}` und `templateVersion`.

## Drei Wege zur Gliederung

1. **Entwurf ohne Modell** (`POST …/outline/draft`, kostenlos): Der Entwurf folgt deterministisch der Dramaturgie des Briefs.
   - Hook: der Leitfakt.
   - Ereignis: die Belegfakten.
   - Wissenschaft: Fakten mit Mechanismus-Stichwort (z. B. „fuel“, „because“, „warm water“, „evaporat…“).
   - Folgen: offene Fragen und Prognosen.
   - Kontext: übrige Fakten.
   - Fazit: ohne neue Fakten.
   - Abschnitte ohne Stoff entfallen.
2. **LLM-Gliederung** (`POST …/outline/generate`): Prompt `script.outline` Version 1.0 über den 113-Adapter.
   - Das Modell bekommt **nur** den Inhalt des Briefs: Lage, Fakten mit claimId, offene Fragen, Bildideen.
   - Der Prompt verbietet neue Zahlen, Daten, Orte und Ursachen sowie das Auffüllen auf eine Ziellänge.
   - Die Antwort wird streng als `outline.v1` geparst und nie „repariert“. Unbrauchbares ergibt `422 model_output_invalid`; die Generierung bleibt protokolliert.
   - Budgetregeln aus 113: ab 1 € Schätzung `402 llm_approval_required`, bis `approvedMaxEur` gesetzt ist. Ist kein Modell konfiguriert, folgt `409 llm_disabled`/`llm_not_configured`.
3. **Manuelle Bearbeitung** (`POST …/outline` mit `{outline, parentVersion}`): Eine neue Version mit Herkunft `edited`.

## Prüfung (`checkOutline`)

Jede Version wird beim Speichern gegen den Brief ihres Snapshots geprüft. Das Ergebnis wird gespeichert (`checkOk`) und mitgeliefert.

- **Blockierend:**
  - ein Kapitel ohne Claim (außer dem Fazit);
  - eine claimId, die im Snapshot weder verwendbarer Fakt noch offene Frage ist (erfundener Beleg);
  - fehlende Pflichtabschnitte (Hook, Kontext, Ereignis, Fazit);
  - zu wenig Stoff für einen Film (Planung 111).
- **Warnungen:**
  - offene Frage außerhalb von „Folgen“ (im Text als offen kennzeichnen);
  - mehrfach verwendeter Claim;
  - neue Fakten im Fazit;
  - ungewöhnliche Reihenfolge (Wissenschaft vor Ereignis ist erlaubt);
  - ungenutzte Kennzahl;
  - Längenhinweise aus 111.
- Speichern mit Problemen ist erlaubt, damit eine Bearbeitung zwischengespeichert werden kann. Das Skript (115) nimmt nur eine Gliederung mit `checkOk = true` an.

## Versionen

- `script_outlines` ist append-only (Trigger) und an Snapshot-Version und -Hash gebunden.
- Konflikte werden über `parentVersion` erkannt (`409 version_conflict`).
- Herkunft ist `drafted`, `generated` (mit Pflichtverweis auf die Generierung, CHECK) oder `edited`.
- `GET …/outline/versions/<n>` liefert eine frühere Version.

## Nachweise

- `packages/core/tests/outline-114.test.mjs`
- `packages/db/tests/outline-114.integration.test.ts`
- `scripts/check-outline-114.mjs`: Produktions-Build. Das LLM wird durch einen lokalen Stellvertreter des Gemini-Endpunkts ersetzt, ohne Netz und ohne Kosten. Geprüft werden die Freigaberegel, die Rückverfolgbarkeit, ein erfundener Claim und eine unbrauchbare Antwort.

Eine Oberfläche zum Bearbeiten folgt mit dem Skripteditor (119).
