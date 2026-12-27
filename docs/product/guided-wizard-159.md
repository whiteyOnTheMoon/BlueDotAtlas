# 159 – Geführter Produktions-Wizard

Stand: 25.12.2026 · DEC-181 bis DEC-187 · Issue [#368](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/368)

## Ziel

Von der Themenwahl bis zum fertigen Film mit möglichst wenigen Knöpfen und Freigaben:

**Thema → Titel → Recherche → Skript → Medien → Stimme → Video → Veröffentlichen**

Jeder Schritt hat **eine** Hauptaktion. Automatische Schritte laufen ohne Rückfrage durch und halten nur bei einem echten Problem an. Echte Freigaben gibt es drei: **Skript**, **Stimme** und **Veröffentlichen**. Dazu kommt im Medienschritt die Rechtebestätigung „Use these media“: Ohne bestätigte Rechte wird kein Film gerendert. Bleibt immer gleich: Es wird nichts erfunden. Jeder Fakt braucht ein wörtliches Zitat aus einer gelesenen Seite.

## Umsetzung in vier Schritten (PRs)

| PR | Inhalt | Stand |
| --- | --- | --- |
| 1 | Neuer Wizard mit 8 Schritten; Thema, Titel und automatische Recherche; alte Hinweise und Notiz-Gates entfernt | gemergt (#369) |
| 2 | Skript in einem Durchgang (Gliederung, Text, Verlängerung, Bildideen) mit einer Freigabe | gemergt (#370) |
| 3 | Medien automatisch zuordnen; ein Clip darf über 2–3 Szenen laufen, wenn er zum Thema passt und Material knapp ist | gemergt (#371) |
| 4 | Stimme und Video zusammengefasst | gemergt (#372) |
| 5 | Korrektur nach dem ersten VPS-Test: Szenen suchen wieder echtes Material (höchstens ein Drittel Renderer-Grafiken) | gemergt (#373) |
| 6 | Fehlende Bildideen werden bei der Freigabe ergänzt, Fehler werden angezeigt | gemergt (#374) |
| 7 | Audio-Prüfung nur noch als Hinweis, keine Bestätigung pro Segment | gemergt (#375) |
| 8 | Kleine Bilder nur als Warnung; Ladekreisel überall | dieser Stand (DEC-187) |
| M13 | Veröffentlichen | Paket (141) und privater Upload (140) |

## Bedienung (Stand PR 4)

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
- **5 Medien (DEC-183):** Zwei Knöpfe.
  - **„Find media“** startet die fälligen Medienjobs (134): Suche zum Thema und je Szene bei NASA und Wikimedia Commons, dann die Vorauswahl aus den Projektmedien (110). Hat eine Szene danach noch nichts, nimmt der Wizard den besten Szenenvorschlag (108) mit klarer Lizenz, also gemeinfrei, US-Regierungswerk, CC0, CC BY oder eigenes Werk. Er importiert ihn, gibt ihn für das Projekt frei (der Download startet, 105) und ordnet ihn der Szene zu. Je Lauf höchstens 12 Importe und 3 Versuche je Szene.
  - Die Liste zeigt je Szene das Medium mit Anbieter, Lizenz (mit Link) und Credit. Bei Szenen ohne Material steht, was stattdessen kommt:
    - **Ein Clip läuft weiter:** Der Clip der vorigen oder nächsten Szene läuft weiter, höchstens über **3 Szenen** hintereinander. Der Renderer setzt dort fort, wo die vorige Szene aufgehört hat, mit hartem Schnitt. Ist der Clip zu kurz, zeigt er dessen letzte Sekunden.
    - **Grafik:** Sonst zeichnet der Renderer eine Grafik.
    - Karten, Diagramme und Titel baut der Renderer ohnehin.
  - **„Use these media“** ist die Rechtebestätigung. Sie trägt die dokumentierte Anbieterlizenz als geprüft ein (Vorschau und Film), bestätigt die Projektrechte (106) und die Szenen (110) und dokumentiert für jede Szene ohne Material den Fallback mit Begründung (109, auditiert). Medien mit unklarer Lizenz, Drittmaterial (099), Share-alike, NC/ND, gesperrtem Status oder fehlgeschlagenem Download bleiben draußen, mit Grund in der Liste. Ihre Szenen bekommen einen Fallback. Läuft noch ein Download, wartet der Knopf und die Seite prüft alle 10 s neu.
  - **Welche Szenen Material suchen (DEC-185):** Die Bildideen (116) machen aus Szenen mit Zahlen, Orten oder Abläufen gern Karten, Diagramme oder Zeitleisten, die der Renderer selbst zeichnet. Im ersten VPS-Test waren das alle Szenen, und die Mediensuche fand nichts zu tun. Jetzt bleiben Renderer-Grafiken dort, wo sie etwas erklären (Wissenschaftsszenen zuerst), aber höchstens in einem Drittel der Szenen und nie zwei hintereinander. Alle anderen Szenen suchen echtes Material zum Thema und Ort. Von Hand gesetzte Bildideen bleiben unverändert. Fehlen einem Skript die Bildideen (im VPS-Test schlug das Ausfüllen still fehl), zeigt Schritt 4 das an. „Approve script“ füllt sie vor der Freigabe aus und nennt einen Fehler, statt ihn zu verschlucken. Schritt 5 meldet Szenen ohne Bildidee und gilt dann nicht als fertig.
  - Danach führt „Continue to voice →“ weiter. Medien von Hand wählen geht weiter in der Expertenansicht.
- **6 Stimme (DEC-184):**
  - Stimme aus der Liste wählen, dann **„Create narration“**. Der Wizard spricht das freigegebene Skript in kurzen Schritten. Unveränderte Abschnitte werden wiederverwendet, kurze Aussetzer des Anbieters wartet er ab.
  - Liegen die Kosten über der Freigabegrenze, fragt er zuerst („Approve up to … EUR and start“).
  - Danach den ganzen Take anhören und **„Approve voice“** klicken. Sperren kann nur ein unfertiger Take oder ein Take zu einer anderen Skriptversion. Die automatische Audio-Prüfung (Übersteuerung, Klicks, Stille, Tempo) ist ein Hinweis (DEC-186): Du hörst den Take an und entscheidest selbst. Gemeldete Klicks musst du nicht mehr Segment für Segment bestätigen.
  - Hörproben, Aussprache und Audio-Prüfung liegen unter „Voice details“.
- **7 Video (DEC-184):**
  - Nach der Stimmfreigabe führt **„Generate video →“** direkt in Schritt 7 und startet dort einmal von selbst.
  - **„Generate video“** speichert den Szenenplan (135), läuft durch alle Render-Prüfungen (136) und reiht den Render ein (137). Was fehlt, nennt der Wizard mit dem Schritt, in dem es zu beheben ist.
  - Fortschritt, Abbrechen, Wiederholen, Player und Download zeigt die Render-Steuerung. Szenenplan, Prüfliste und Produktionsprotokoll liegen darunter zum Aufklappen.
- **Laden (26.12.2026):** Der Wizard zeigt sofort „Loading the project…“ und dann den Schritt, sobald das Projekt da ist. Die Häkchen der Schritte füllen sich, sobald der jeweilige Status antwortet; ein langsamer Status hält die Seite nicht mehr auf. Läuft ein aktueller Render, gilt auch Schritt 5 als erledigt.
- **8 Veröffentlichen:** Veröffentlichungspaket (141, DEC-188): Titel, Beschreibung mit Kapiteln, Quellen und Bildnachweisen, Tags und ein Thumbnail aus einem Standbild des Films, eine Freigabe „Approve package“. Danach lädt „Upload to YouTube (private)“ das Paket als privates Video hoch (140, DEC-189; [Paket](publish-package-141.md), [Upload](youtube-upload-140.md)).

Die Schritte stehen oben als Leiste. Erledigte Schritte haben einen Haken, jeder Schritt ist jederzeit anklickbar.

## Längenschätzung

`researchEstimate(brief)` in `packages/core/src/guided-wizard.ts` baut aus dem Recherche-Brief dieselbe Gliederung wie Schritt 5 (`draftOutlineFromBrief`) und liest ihre geplante Länge (`checkOutline(...).plan.totalSeconds`). Das Ziel ist `LONG_FORM_MIN_SECONDS` = 480 s.

API: `GET /api/v1/projects/<id>/research` (nur Admin). Antwort:
- das gewählte Thema;
- die Faktenzahlen (gesamt, aus Meldungen, Hintergrund);
- die Schätzung `live` für alle geprüften Fakten jetzt;
- die Schätzung `snapshot` für den letzten gespeicherten Snapshot.

## Clip über mehrere Szenen

- **Neue Fallback-Art `continue_clip`** in der Medienabdeckung (109), Migration `0040`.
- **Scene Director (135):** Eine Szene ohne Medium mit diesem Fallback zeigt den Videoclip der Nachbarszene, zuerst den der vorigen, dann den der nächsten. Voraussetzung: Höchstens `MAX_CLIP_RUN` = 3 Szenen hintereinander zeigen denselben Clip. Geht das nicht, bekommt sie eine Grafik, mit Warnung. Still gefüllt wird nichts: Ohne dokumentierten Fallback bleibt die Lücke.
- **Render (137):** Zeigen aufeinanderfolgende Szenen denselben Clip, beginnt jede dort, wo die vorige aufgehört hat (`assetInFrame`), mit hartem Schnitt statt Überblendung. Die Cliplänge kommt aus der Bibliothek (`duration_ms`).
- **Gleiche Regel im Wizard:** `planSceneMedia` in `packages/core/src/guided-wizard.ts` rechnet dieselbe Regel für die Vorschau und die Fallbacks. `wizardLicenseConfirmation` entscheidet, welche Lizenzen der Wizard bestätigen darf.

## Look des Films (DEC-190)

- **DEC-191: Jede Szene zeigt ein Video.**
  - „Find media“ übernimmt nur Videos, auch für Szenen, die bisher nur ein Foto haben.
  - Ein Clip darf über bis zu 3 Szenen weiterlaufen. Danach zeigt die Szene das nächstgelegene andere Video.
  - Fotos gibt es nur, wenn der Film gar kein Video hat.

- Jeder Film beginnt mit dem Brand-Intro und endet mit dem Brand-Outro.
- Jede Szene zeigt Footage. Fehlt einer Szene ein eigenes Medium, läuft der Clip der Vorszene weiter, oder sie nimmt das nächstgelegene Medium des Films. Texttafeln ohne Bild gibt es nicht mehr, solange der Film überhaupt ein Bild hat.
- Unter der Stimme liegt ein eigener, synthetischer Musikteppich. Dazu kommt der Dokumentar-Look wie beim Hurricane-Film.

## Stabil auf dem kleinen VPS

- **Ein Verbindungs-Pool für den Server:** Bisher öffnete jede Anfrage bis zu drei neue Datenbank-Verbindungen (Proxy, Anmeldeprüfung, Daten). Lädt der Wizard mehrere Anfragen gleichzeitig, liefen diese Verbindungen auf der Datenbank mit 0,25 CPU zeitweise in den 5-s-Timeout. Die Folge waren „Authentication temporarily unavailable“ und „render worker not set up“.
- Jetzt teilt sich der Next.js-Server einen langlebigen Pool je Prozess: höchstens 6 Verbindungen, 15 s Verbindungs-Timeout. Worker und Skripte behalten ihren eigenen kleinen Pool.
- **Schritt 7:** Ist der Server kurz nicht erreichbar, zeigt Schritt 7 einen Hinweis und versucht es nach 4 s erneut. „Not set up“ steht nur noch da, wenn der Server das wirklich meldet.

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
- `packages/core/tests/guided-media-159.test.mjs`:
  - Clip läuft weiter, höchstens 3 Szenen;
  - ohne Fallback nichts gefüllt;
  - Clip ohne Rechte wird nie fortgesetzt;
  - Render setzt den Clip fort und klemmt am Clipende;
  - `planSceneMedia` gleich wie der Scene Director;
  - nur klare, vollständige Lizenzen werden bestätigt.
- `scripts/check-full-wizard-139.mjs`:
  - Anlegen, Thema und Titel laufen über den Wizard;
  - „Start research“ überspringt vorhandene Meldungsfakten und liest keine Seite doppelt;
  - danach entsteht Snapshot v2 mit 7 Fakten, offen als „kürzer als 8 Minuten“ markiert;
  - „Write script“ plant, schreibt, erweitert kurze Szenen und füllt Bildideen; der ganze Text steht da; „Approve script“ gibt alle Szenen und die Version frei;
  - „Find media“ mit abgeschalteten Anbietern (kein Netz), danach dokumentiert „Use these media“ für jede Szene ohne Material eine Grafik; die Abdeckung hat keine Lücke mehr;
  - „Create narration“ und „Approve voice“ im Wizard, dann startet „Generate video →“ Szenenplan, Prüfung und Render ohne weiteren Klick; der Worker rendert das MP4.
- Angepasst:
  - `check-projects-031`, `check-project-brief-131`, `check-ui-gate-074` und `check-ui-review-073` (Tastaturweg durch den Wizard; Barrierefreiheit von Themen- und Rechercheschritt);
  - `check-wizard-032`: Expertenansicht, 404 für unbekannte Schritte, alte Links führen zum Wizard.
