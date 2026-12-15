# 133 – Topic-Auswahl an den Research-Snapshot binden

**Issue:** #157 · **Entscheidung:** DEC-164 · **Status:** zur Abnahme

## Zweck

Das Skript erhält genau die ausgewählten und geprüften Research-Daten. Was nicht geprüft oder blockiert ist, erreicht weder Gliederung noch Sprechertext, und das ist im Studio sichtbar.

## Schritt 3 „Discover Topics“

Wie bisher gilt für Schritt 3 (094/095):

- Topics lassen sich vergleichen, bis zu drei nebeneinander.
- „Select Topic“ friert Brief, Aussagen, Meldungen und Datenstand als Snapshot ein, dazu den aktiven Quellenstand (132).

Neu ist das Panel „Handoff to the script“ unter der Topic-Liste:

- **Topic und Snapshot-Version.**
- **Quellen:** Zahl der mit dem Snapshot eingefrorenen Quellen und der Meldungen.
- **Projekt-Brief** (131): Sprache, Ziellänge, Revision.
- **Gliederung und Skript:** ob sie auf dem neuesten Snapshot des gewählten Topics beruhen:
  - „current“: auf dem neuesten Snapshot;
  - „older snapshot“: die Recherche wurde seitdem aktualisiert, vor der Freigabe prüfen;
  - „other topic“: die Fassung beruht auf einem abgewählten Topic.
- **Handed to the script:** die Fakten des eingefrorenen Briefs, nur Aussagen mit Review „confirmed“ oder „qualified“, eingeschränkte mit ihrem Vorbehalt.
- **Open questions:** dürfen nur als offen erwähnt werden.
- **Not handed to the script:** jede andere Aussage des Snapshots mit Grund:
  - blockiert;
  - unklar (nur als offene Frage);
  - ungeprüft;
  - geprüft, aber nicht unter den ausgewählten Fakten.

Das Panel aktualisiert sich nach „Select Topic“ und „Accept updates“ ohne Reload.

## Regeln auf dem Server

- Die Übergabe `research-handoff-133-v1` wird aus dem neuesten Snapshot berechnet. Es gibt keine neue Tabelle und keine Migration.
- **Prüfungen:**
  - Ein Fakt ohne Aussage im Snapshot ist ein Fehler.
  - Ein Fakt mit einem Review außer „confirmed“ oder „qualified“ ist ein Fehler.
  - Ein Fakt ohne aktiven Beleg ist ein Hinweis.
  - Weniger als drei Fakten sind ein Hinweis.
- Ein SHA-256 über Snapshot-Hash, Register-Hash, Projekt-Brief und Faktenliste kennzeichnet den Übergabestand. Er ändert sich mit jeder neuen Recherche.
- **Speichersperre:** Gliederung (114) und Skript (112) werden nur gespeichert, wenn ihr Snapshot zum aktuell gewählten Topic gehört. Sonst lautet die Antwort 409 wie bei einem unbekannten Snapshot.
- Die Prompts für Gliederung und Sprechertext erhalten nur die Brief-Fakten und offenen Fragen (114/115). Die Tests prüfen das gegen die Übergabe.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/research-handoff` | Snapshot, Quellenstand, Projekt-Brief, Übergabe (Fakten, offene Fragen, Ausschlüsse, Prüfungen), Übergabe-Hash, Bindung von Gliederung und Skript |

Nur lesend; andere Methoden antworten mit 405.

## Prüfung

- **Core:** `research-handoff-133`:
  - nur bestätigte und eingeschränkte Fakten;
  - Ausschlussgründe;
  - Prompt-Eingaben von Gliederung und Sprechertext enthalten nur übergebene Aussagen;
  - Prüfungen bei inkonsistentem Snapshot;
  - Bindungszustände.
- **DB:** `research-handoff-133`:
  - leere Übergabe vor der Auswahl;
  - Übergabe mit Register;
  - Gliederung „current“;
  - neue Recherche → „older snapshot“;
  - Topic-Wechsel → „other topic“;
  - Skript und Gliederung auf dem alten Topic werden abgewiesen.
- **E2E:** `scripts/check-research-handoff-133.mjs` in Chrome:
  - fünf Aussagen mit den Reviews bestätigt, eingeschränkt, unklar und blockiert;
  - „Select Topic“ in Schritt 3, danach zeigt das Panel genau drei Fakten und zwei Ausschlüsse;
  - Projekt-Brief Deutsch, 8 Minuten;
  - die Gliederung zitiert nur übergebene Aussagen;
  - „Accept updates“ markiert die Gliederung als „älterer Snapshot“;
  - Eingabeprüfung;
  - axe ohne schwere Verstöße.

## Grenzen

- Sprache und Ziellänge werden angezeigt und gehen in den Übergabe-Hash ein. Die Prompts schreiben weiterhin englischen Text, und die Laufzeitschätzung (117) nutzt die Ziellänge noch nicht.
- Fassungen auf einem älteren Snapshot desselben Topics bleiben gültig, damit ein Skript reproduzierbar bleibt (095); sie werden nur markiert.
- Projekte ohne gewähltes Topic (ältere Testdaten) sind von der Speichersperre nicht betroffen.
