# 159 – Geführter Produktions-Wizard

Stand: 24.12.2026 · DEC-181, DEC-182 · Issue [#368](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/368)

## Ziel

Von der Themenwahl bis zum fertigen Film mit möglichst wenigen Knöpfen und Freigaben:

**Thema → Titel → Recherche → Skript → Medien → Stimme → Video → Veröffentlichen**

Jeder Schritt hat **eine** Hauptaktion. Automatische Schritte laufen ohne Rückfrage durch und halten nur bei einem echten Problem an. Echte Freigaben gibt es nur drei: **Skript**, **Stimme** und **Veröffentlichen**. Bleibt immer gleich: Es wird nichts erfunden. Jeder Fakt braucht ein wörtliches Zitat aus einer gelesenen Seite.

## Umsetzung in vier Schritten (PRs)

| PR | Inhalt | Stand |
| --- | --- | --- |
| 1 | Neuer Wizard mit 8 Schritten; Thema, Titel und automatische Recherche; alte Hinweise und Notiz-Gates entfernt | gemergt (#369) |
| 2 | Skript in einem Durchgang (Gliederung, Text, Verlängerung, Bildideen) mit einer Freigabe | dieser Stand (DEC-182) |
| 3 | Medien automatisch zuordnen; ein Clip darf über 2–3 Szenen laufen, wenn er zum Thema passt und Material knapp ist | geplant |
| 4 | Stimme und Video zusammengefasst | geplant |
| M13 | Veröffentlichen | später |

## Bedienung (Stand PR 2)

- **Dashboard:** „+ Create New Video“ legt mit einem Klick einen privaten Entwurf an („New video“) und öffnet den Wizard bei Schritt 1. Sprache, Ziellänge und Notiz bleiben in der Expertenansicht (Schritt „New Video“) änderbar.
- **1 Thema** (`/admin/projects/<id>/produce/topic`): Themen aus den Nachrichtenquellen, die geeignetsten zuerst, mit Ampel. „Choose“ wählt das Thema und geht weiter.
- **2 Titel:** Das Feld ist mit dem Themennamen vorbelegt. „Save and continue →“ speichert und geht weiter.
- **3 Recherche:** Ein Knopf, „Start research“. Er läuft im Browser in kurzen Einzelschritten (Cloudflare bricht Anfragen nach etwa 100 s ab):
  1. Fakten aus den Meldungsseiten des Themas, aber nur, wenn es noch keine gibt (DEC-171). Wenn die Meldungen nicht lesbar sind, geht es mit Hintergrundwissen weiter.
  2. Hintergrundwissen (DEC-180) in bis zu **3 Runden**, solange das Material keinen Film von **8 Minuten** trägt. Seiten, aus denen schon Fakten stammen, werden nicht erneut gelesen. Das LLM bekommt sie als „schon gelesen“ und schlägt andere Seiten vor (`background.pages` 1.1). Bringt eine Runde nichts Neues, endet die Suche.
  3. Das Ergebnis wird als Themen-Snapshot gespeichert, also als die Grundlage, aus der das Skript entsteht. „Accept updates“ ist dafür nicht mehr nötig.

  Danach zeigt der Wizard die Zahl der Fakten (davon Hintergrund) und die geschätzte Filmlänge. Wenn es weniger als 8 Minuten sind, sagt er das offen. Man kann eigene Erklärseiten (bis 5 Adressen) eintragen und „Research more“ klicken oder mit einem kürzeren Film weitermachen. Wenn noch zu wenige bestätigte Fakten für ein Skript vorliegen, gibt es kein „Weiter“.
- **4 Skript (DEC-182):** Ein Knopf, „Write script“. Auch er läuft in kurzen Einzelschritten:
  1. Er plant die Kapitel aus der gespeicherten Recherche (Gliederung 114, kostenlos). Ist die Recherche neuer als die Gliederung, plant er neu.
  2. Die KI schreibt den Text nur aus den bestätigten Fakten (115).
  3. Zu kurze Szenen schreibt er voller (DEC-179).
  4. Szenen mit offenem Faktencheck-Befund (118) schreibt er einmal neu.
  5. Er füllt die Bildideen (116, kostenlos).

  Danach steht der ganze Text zum Lesen da, mit Länge und Version. **„Approve script“** gibt mit einem Klick alle Szenen und die Version frei. Sind noch Faktencheck-Befunde offen, ist der Knopf gesperrt. Unter „Edit scenes in detail“ (Szeneneditor 119) korrigierst du den Text oder markierst einen Fehlalarm, danach geht die Freigabe. Trägt das Material keine Gliederung, nennt der Wizard die Probleme und schickt dich zurück zur Recherche.
- **5–7 Medien, Stimme, Video:** Vorerst die bekannten Panels aus dem Studio. Die PRs 3 und 4 kürzen sie.
- **8 Veröffentlichen:** Platzhalter bis M12/M13.

Die Schritte stehen oben als Leiste. Erledigte Schritte haben einen Haken, jeder Schritt ist jederzeit anklickbar.

## Längenschätzung

`researchEstimate(brief)` in `packages/core/src/guided-wizard.ts` baut aus dem Recherche-Brief dieselbe Gliederung wie Schritt 5 (`draftOutlineFromBrief`) und liest ihre geplante Länge (`checkOutline(...).plan.totalSeconds`). Das Ziel ist `LONG_FORM_MIN_SECONDS` = 480 s.

API: `GET /api/v1/projects/<id>/research` (nur Admin). Antwort:
- das gewählte Thema;
- die Faktenzahlen (gesamt, aus Meldungen, Hintergrund);
- die Schätzung `live` für alle geprüften Fakten jetzt;
- die Schätzung `snapshot` für den letzten gespeicherten Snapshot.

## Expertenansicht und Bereinigung

Das bisherige Sieben-Schritte-Studio heißt jetzt **Expertenansicht** (`/studio/<schritt>`). Es bleibt für Korrekturen von Hand. Entfernt wurden die Altlasten aus 032/070/071:

- das Notizfeld je Schritt mit Autosave, Versionen und „Submit for editorial review“;
- die Badges „Missing input / Input complete“;
- die Zeile „Before render: N items are still missing“;
- die alte „Render checklist“ mit gesperrtem „Start render“;
- „Reload latest saved wizard“.

Die reinen Regeln dazu (`packages/core/src/gating.ts`) sind gelöscht. Die echte Render-Prüfung vor dem Start bleibt der Preflight aus 136. Die Notiz-API (`/wizard/steps/N`) bleibt für bestehende Daten erhalten, die Oberfläche nutzt sie nicht mehr.

## Tests

- `packages/core/tests/guided-wizard-159.test.mjs`: Schrittliste, Längenschätzung, keine doppelt gelesenen Hintergrundseiten.
- `scripts/check-full-wizard-139.mjs`:
  - Anlegen, Thema und Titel laufen über den Wizard;
  - „Start research“ überspringt vorhandene Meldungsfakten und liest keine Seite doppelt;
  - danach entsteht Snapshot v2 mit 7 Fakten, offen als „kürzer als 8 Minuten“ markiert;
  - „Write script“ plant, schreibt, erweitert kurze Szenen und füllt Bildideen; der ganze Text steht da; „Approve script“ gibt alle Szenen und die Version frei.
- Angepasst:
  - `check-projects-031`, `check-project-brief-131`, `check-ui-gate-074` und `check-ui-review-073` (Tastaturweg durch den Wizard; Barrierefreiheit von Themen- und Rechercheschritt);
  - `check-wizard-032`: Expertenansicht, 404 für unbekannte Schritte, alte Links führen zum Wizard.
