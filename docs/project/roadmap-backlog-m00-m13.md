# Vollständiger Roadmap-Issue-Index – M00 bis M13

> **Quelle:** [Master Roadmap V0.1 (PDF)](BlueDotAtlas_Roadmap.pdf) · [Vollständiger Textspiegel](master-roadmap-v01-text.md) · **158 Aufgaben / 14 Meilensteine / 158 einzigartige GitHub-Issues**, Abgleich am 19.11.2026 (UTC).

**Statusstand 19.11.2026 (UTC):** Roadmap-Aufgaben **001–029 für den vereinbarten Scope abgenommen** (029-Vorschau-Abnahme DEC-043, Squash-Merge PR #194 nach final grüner CI freigegeben), **030–034 begrenzt abgenommen (DEC-044/045/046/048/049); 035: abgenommen/gemergt (DEC-050), 036 im technischen Rechte-/Quellenreview, 037–158 im Backlog**. **Kein produktives M02-Gesamtgate**. Der Aufgaben- und Meilensteinimport ist vollständig, **nicht** die inhaltliche Umsetzung der späteren Aufgaben. **Der Aufgabenimport ist abgeschlossen, nicht die Umsetzung.** GitHub-Issue-Nummern sind nicht gleich Roadmap-Nummern.

**Native GitHub-Meilensteine sind eingerichtet:** Nach ausdrücklicher Betreiberfreigabe von [PR #183](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/183) wurden **M00–M13 als 14 native Meilensteine** angelegt. [GitHub Actions #44441286199](https://github.com/whiteyOnTheMoon/BlueDotAtlas/actions/runs/44441286199) meldete: `PASS: 14 native GitHub milestones exist, all 158/158 Issues assigned.` Der Workflow prüfte die Zuordnungen **erneut per GitHub-API** (DEC-035). Das [Manifest](roadmap-milestones-v01.json) bewahrt die Quelle.

**Abweichungen:** Repository bleibt ausdrücklich öffentlich (DEC-034). Aufgabe 013 ist ein begrenzter 8-Sekunden-FFmpeg-Nachweis, **kein** voller lizenzgeprüfter Remotion-/60s-Pilotfilm. Früher freigegebene Issue-Titel können von Original-Roadmap-Titeln abweichen; hier stehen die **Quelltitel**.

## M00 – Marke, Gestaltung und filmische Identität (001–009)

**Abnahmetor laut Roadmap:** Brand-Kit V0.1 ist freigegeben; ein 10-Sekunden-Motion-Test sieht nach blueDotAtlas aus.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **001** | Markenversprechen und Tonalität festlegen | [#1](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/1) | Abgenommen |
| **002** | Wortmarke und Schreibweise normieren | [#3](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/3) | Abgenommen |
| **003** | Logorichtungen skizzieren und auswählen | [#5](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/5) | Abgenommen |
| **004** | Farbwelt und Kontrastregeln definieren | [#7](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/7) | Abgenommen |
| **005** | Typografie und Schriftlizenzen festlegen | [#9](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/9) | Abgenommen |
| **006** | Bildsprache und Thumbnail-Regeln erstellen | [#13](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/13) | Abgenommen |
| **007** | Motion-Design-Basics gestalten | [#16](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/16) | Abgenommen |
| **008** | Web-Designsystem als kompaktes UI-Kit anlegen | [#19](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/19) | Abgenommen |
| **009** | Brand-Gate abnehmen | [#21](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/21) | Abgenommen |

## M01 – Produktgrenzen, technische Vorprüfung und Projektsteuerung (010–020)

**Abnahmetor laut Roadmap:** MVP-Scope und Architektur sind entschieden; VPS kann einen realistischen 1080p-Test leisten oder es gibt eine dokumentierte Alternative.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **010** | Produktziel und Nicht-Ziele als PRD fixieren | [#23](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/23) | Abgenommen |
| **011** | Messbare Video-Erfolgskriterien definieren | [#25](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/25) | Abgenommen |
| **012** | VPS-Inventur und Ressourcenbudget erheben | [#27](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/27) | Abgenommen |
| **013** | VPS-Render-Spike durchführen | [#29](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/29) | Abgenommen |
| **014** | Rechte- und Nutzungsrisiken katalogisieren | [#31](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/31) | Abgenommen |
| **015** | Anbieterstatus und aktuelle Dokumentation prüfen | [#32](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/32) | Abgenommen |
| **016** | Budget und Freigabegrenzen festsetzen | [#33](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/33) | Abgenommen |
| **017** | Kernarchitektur und Systemgrenzen festlegen | [#34](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/34) | Abgenommen |
| **018** | GitHub-Repository und Arbeitsregeln aufsetzen | [#35](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/35) | Abgenommen |
| **019** | Roadmap in GitHub-Milestones übertragen | [#36](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/36) | Abgenommen (DEC-035, Sync verifiziert) |
| **020** | Definition of Ready/Done und Dokumentationsregeln beschließen | [#37](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/37) | Abgenommen (DEC-036; DoR/DoD und ADR-Regeln) |

## M02 – Grundsystem, Datenmodell und VPS-Betrieb (021–034)

**Abnahmetor laut Roadmap:** Geschütztes Admin-Dashboard, Projekt-CRUD und Render-Job sind über HTTPS erreichbar; Neustart und Restore funktionieren.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **021** | Monorepo und Basistooling initialisieren | [#38](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/38) | Abgenommen / Issue geschlossen |
| **022** | Next.js-Anwendung und App-Shell einrichten | [#39](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/39) | Abgenommen / Issue geschlossen |
| **023** | PostgreSQL und ORM mit Migrationen starten | [#40](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/40) | Abgenommen / Issue geschlossen |
| **024** | Projekt- und Video-Datenmodell erstellen | [#41](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/41) | Abgenommen / Issue geschlossen |
| **025** | Admin-Authentifizierung implementieren | [#42](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/42) | Abgenommen / Issue geschlossen |
| **026** | API-Routen und Eingabevalidierung schaffen | [#43](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/43) | Abgenommen / Issue geschlossen |
| **027** | Jobqueue und Renderworker als eigenen Prozess anlegen | [#44](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/44) | Abgenommen / Issue geschlossen |
| **028** | Persistenten lokalen Dateispeicher strukturieren | [#45](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/45) | Abgenommen / Issue geschlossen |
| **029** | Docker Compose und Reverse Proxy einrichten | [#46](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/46) | Öffentliche Vorschau abgenommen (DEC-043); kein produktiver Admin |
| **030** | Secrets und Konfigurationsverwaltung absichern | [#47](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/47) | Abgenommen (DEC-044); PR #195 gemergt |
| **031** | Projekt-CRUD im Dashboard anbieten | [#48](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/48) | Abgenommen (DEC-045), Squash PR #196 |
| **032** | Persistente Wizard-Zustände und Autosave vorbereiten | [#49](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/49) | Abgenommen (DEC-046), Squash PR #197 |
| **033** | CI-Pipeline und Basistests aktivieren | [#50](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/50) | Abgenommen DEC-048, PR #198 Squash gemergt, Issue abgeschlossen |
| **034** | Backup-, Restore- und Überwachungs-MVP einrichten | [#51](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/51) | Repository-/CI-MVP abgenommen (DEC-049), PR #200 gemergt, Issue geschlossen; keine echte VPS-Backup-/Restore-Freigabe |

## M03 – Erster echter 60-Sekunden-Film – technischer Proof (035–048)

**Abnahmetor laut Roadmap:** 60-Sekunden-MP4 in 1920×1080 wird auf dem VPS gerendert, im Admin abgespielt und gemeinsam anhand der Film-Checkliste abgenommen.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **035** | Ein geeignetes Demonstrationsthema festlegen | [#59](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/59) | DEC-050 angenommen, PR #201 Squash `0e399bd` gemergt, Issue geschlossen |
| **036** | Rechtegeprüftes Testmaterial zusammenstellen | [#60](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/60) | Drei tatsächlich bytegeprüfte NASA-/NOAA-Quellen nach Betreiber-Sichtung für **internen privaten Test** als **stummes Bild** akzeptiert; Credits/Herkunft dokumentiert, lokale Dateihashprüfung vor Montage, Veröffentlichung weiterhin ungeprüft. NOAA Ernesto UNREVIEWED; Saildrone BLOCKED. |
| **037** | 60-Sekunden-Skript und Shotlist schreiben | [#61](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/61) | 102-Wort-Skript und [neun Shots / 1800-Frame-Plan](../pilot/60s-script.json) nach Betreiber-OK über [PR #206](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/206) gemergt; Issue abgeschlossen; Planung ohne Render-Go. |
| **038** | Remotion-Projekt mit 1080p-Profil einrichten | [#62](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/62) | 1080p/30fps-Profil und synthetischer 10s-CI-Render im Feature-PR; Test-/Mergefreigabe und Abschluss noch offen, kein 60s-/VPS-Go. |
| **039** | Cinematic-Footage-Komponente erstellen | [#63](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/63) | `FootageScene.tsx` und privater 6s-Zweiquellen-/Dreiszenen-Remotion-Proof mit exaktem SHA-Gate und ohne Publikations-Artefakte im Feature-PR; CI/Betreiberfreigabe noch offen. |
| **040** | Motion-Graphics-Komponente erstellen | [#64](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/64) | Wiederverwendbare Lower Thirds, Ort/Datum/Quellenhinweis und streng belegbare Metrik; echte synthetische 8s/1080p-Remotion-Probe und temporäres QA-Artefakt im Feature-PR; Renderbelege und Betreiberabnahme abgeschlossen, [PR #210](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/210) mit Squash `8e20140` auf `main`. |
| **041** | Eine echte wissenschaftliche Animation prototypisieren | [#65](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/65) | `ScienceScene.tsx`: NOAA-belegte qualitative Prozessanimation Verdunstung → Aufstieg/Abkühlung → Kondensation/Wärmefreisetzung; eigener echter synthetischer 9s/1080p30-Proof mit drei Phasenstills im Feature-PR; Zehn grüne CI-Workflows, Bildabnahme und Betreiberfreigabe abgeschlossen, [PR #211](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/211) mit Squash `e435074` auf `main`. |
| **042** | Frühe TTS-Schnittstelle für den Piloten anschließen | [#66](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/66) | Vorbereiteter echter Offline-TTS-Test (Kokoro/MIT+Apache-2.0) für sieben 037-Sprecherabschnitte, one-voice/48kHz-Stimmenprofil, nur kurzlebiges internes WAV/Timing-Artifact; 48,593s echte WAV-Probe, vorläufige Stimme `bm_george` akzeptiert, sieben grüne CI-Workflows, [PR #212](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/212) mit Squash `64e0c05` auf `main`; kein bezahltes Abo. |
| **043** | Musik-/Ambience-Regeln und Audio-Mix umsetzen | [#67](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/67) | `packages/video/audio-mix/`: vier getrennte Spuren, zeitfensterbasiertes Ducking und Musik über das stumme 6s-Outro bis zum Schlussfade; echter 16s/48kHz-PCM16-Test ausschließlich mit eigens erzeugten Tönen, ohne ungeprüfte Musik/Film-/VPS-Freigabe. 12 grüne Workflowtypen und Betreiberabnahme, [PR #213](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/213) Squash `af5c9f5` nach `main`. |
| **044** | Szenen und Ton über eine Timeline verbinden | [#68](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/68) | `docs/pilot/pilot-timeline.json`: 9 Shots, 1800f/60s, 7 samplegenaue 042-Narrationsfenster ohne Tempoänderung, zwei 9f-Brand-Dissolves und Musik durch das Outro. Geplanter echter 60s/H264/AAC-Proxy nur mit originalen synthetischen Bild-/Tonmarkern und realer, isoliert erneut erzeugter 042-Stimme; keine Medien-/Filmfreigabe. Realer 60s-Storyboard-Proof (H.264/AAC), zwölf grüne Workflows und Betreiberfreigabe abgeschlossen, [PR #214](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/214) Squash `f4c69bd` auf `main`. |
| **045** | FFmpeg-Exportprofil und Medienprüfung ergänzen | [#69](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/69) | `render/preset-1080p.json`: 1920×1080/30fps/yuv420p/BT709/H264 High/AAC-LC 48kHz stereo/MP4 `+faststart`; isolierter tatsächlicher 8s-Original-Testsrc2/Sinus-Encode und unabhängiger ffprobe-/MP4-Atom-/Volldecode-Check, negative Rechte-/Profiltests. Keine echte 60s-Filmproduktion, kein Originalfootage, kein VPS. 7/7 final grüne CI-Checks, PR #215 Squash `baa1d63` gemergt, Issue #69 nach Betreiberfreigabe abgeschlossen. |
| **046** | Renderauftrag auf VPS über Queue ausführen | [#70](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/70) | **Abgeschlossen (25.11.2026):** privater 60s-Pilotfilm per Admin-Button → PostgreSQL-Queue → Worker `renderer046film` auf dem VPS `succeeded` (PR #230–#235; FFmpeg/SVG-Renderer, 1800 f/30/1/60,000 s); Issue geschlossen |
| **047** | Video-Vorschau, Download und Archivierung bereitstellen | [#71](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/71) | **Abgeschlossen (25.11.2026):** `/admin/projects/:id/video` mit HTML5-Player, Original-Download und Metadaten, unveröffentlicht (PR #236); Issue geschlossen |
| **048** | Filmische Abnahme des ersten Clips durchführen | [#72](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/72) | **Abgeschlossen (26.11.2026): Wiederholung BESTANDEN** mit dem privaten V2-Film (DEC-066, [60s-review.md](../pilot/60s-review.md)); erste Abnahme war „nicht bestanden – Diashow-Wirkung“. **M03 geschlossen** |

## M04 – Scene Director und professionelle Video Engine (049–063)

**Abnahmetor laut Roadmap:** Eine typisierte Scene-Director-Timeline rendert unterschiedliche Szenenarten, erkennt Qualitätsmängel und kann 8–10 Minuten stabil ausgeben.

**Stand 12.12.2026: Abnahmetor erfüllt** durch die 063-Abnahme (DEC-081). Offene Einzelaufgaben sind zurückgestellt (siehe Spalte Status); weiter mit M05.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **049** | Scene-Director-Vertrag als Version-1-Schema definieren | [#73](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/73) | **Abgeschlossen** (PR #238, Squash `66168ac`): Zod-Vertrag `@bluedotatlas/core/scene-schema/v1`, JSON Schema, V2-Strukturbeispiel und Negativtests ([README](../../packages/core/scene-schema/v1/README.md)); Issue geschlossen |
| **050** | Visuelle Story-Regeln schriftlich festhalten | [#74](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/74) | **Abgeschlossen** (PR #239, Squash `ad073b2`): [Story-Regeln V1](../video/scene-director-rules.md) (Footage-Vorrang, Abwechslung, Blocklängen, weiche Übergänge, Sprechpausen, Informationstest, Overlay-Dichte, Ausnahmen) |
| **051** | Szenentypen und Fallback-Hierarchie festlegen | [#75](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/75) | **Zur Abnahme (DEC-092):** fünf Visualisierungstypen mit Shot-Arten und Einsatzgrenzen, Fallback-Kette mit Texttafel als letzter Stufe; `scene-taxonomy.mjs` beschreibt je Szene Haupt- und Ersatzvisualisierung, beide über die 054-Sperren geprüft; Hurrikanfilm 7/7 Szenen ([Doku](../video/scene-taxonomy.md)) |
| **052** | Shot-Planner mit Rhythmusregeln implementieren | [#76](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/76) | **Zur Abnahme (DEC-090):** `packages/video/scene-director/shot-planner.mjs` plant aus Sprach-Timeline und Medienkatalog Schnitte an Satzpausen, Clipwahl nach Motiv und Abwechslung, jede Einstellung mit Begründung; Rhythmusbericht (Clip-Schleife und doppelter Abschnitt = Blocker); Hurrikanfilm automatisch geplant ohne Schleifen, 059 ohne Blocker ([Doku](../video/shot-planner-052.md)) |
| **053** | Tatsächliche Audiodauer als Master-Timeline nutzen | [#77](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/77) | **Durch 063 erfüllt:** gemessene Sprachdauer ist die Master-Zeitachse; der VPS-Check vergleicht sie Frame für Frame (DEC-080) |
| **054** | Medien-Auswahlalgorithmus entwickeln | [#78](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/78) | **Zur Abnahme (DEC-091):** `packages/video/scene-director/asset-ranker.mjs`: Sperren (Rechte, Sichtung, Qualität, Auflösung, Länge, Motiv) vor Punkten (Motiv, Ort, Zeitraum, Auflösung, Lizenz, Qualität, Wiederholung); gesetzt wird nur ohne offene Sperre oder mit Betreiber-Freigabe, gesperrte Lizenz nie; Auswahlprotokoll mit Begründung; Planner 052 plant nur freigegebene Clips ([Doku](../video/asset-ranker-054.md)) |
| **055** | Animierte Wissenschaftsdiagramme erstellen | [#79](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/79) | **Zur Abnahme (DEC-096):** `packages/video/charts` mit Line-Chart, Vergleichsbalken, Messwert-Callout und Heatmap aus echten Daten (NOAA-CPC-ONI, Film-DataRefs). Achsen, Einheit, Zeitraum und Quelle stehen in jedem Frame, die Bewegung verzerrt nicht (Test), Clips sind 1080p30 ([Doku](../video/charts-055.md)) |
| **056** | Earth-/Karten-Prototyp bauen | [#80](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/80) | **Zur Abnahme (DEC-097):** `packages/video/maps`, offline aus gemeinfreiem Natural Earth (fester Commit, SHA-256), Web Mercator. Die Fahrt Ostpazifik → Baja California hat kontrollierten Zoom (≤ 1 Stufe/s), an Koordinaten gebundene Marker, Gradnetz, Maßstab und Lizenzzeile ([Doku](../video/maps-056.md)) |
| **057** | Filmische Übergänge und Farbkorrektur standardisieren | [#81](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/81) | **Durch 063 erfüllt:** Crossfade/Dip, Kamerafahrten, einheitliche Farbkorrektur und Musik-Ducking im Scene-Renderer V1 (PR #244–#246, DEC-071); Blendenglitch behoben (PR #257) |
| **058** | Textgrafiken und Legenden begrenzen | [#82](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/82) | **Zur Abnahme (DEC-098):** `packages/video/graphics` mit kurzen Einblendungen für Ort, Institut, Jahr und Kernwert sowie einer automatischen Prüfung von Safe-Area, Kontrast (Worst Case ≥ 4,5:1), Überlappung, geschützten Bildbereichen und Lesedauer. Der v2g-Film hat 0 Blocker ([Doku](../video/text-graphics-058.md)) |
| **059** | Scene-Director-QA-Linter hinzufügen | [#83](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/83) | **Zur Abnahme (DEC-089):** `packages/video/qa/scene-lint.mjs` mit 33 Regeln (12 Blocker, Rechte als Blocker nur bei Veröffentlichung), CLI `scripts/scene-lint-059.mjs`, eine bewusst schlechte Test-Timeline je Regel; Hurrikanfilm v2g ohne Blocker; fand fehlende Quellen der P60-Clips (behoben) ([Doku](../video/scene-lint-059.md)) |
| **060** | Timeline-Preview und Render-Manifest erstellen | [#84](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/84) | **Zur Abnahme (DEC-094):** `render-manifest.v1.json` mit Reihenfolge, Media-In/Out, Medien, Audio, Datenständen, Quellen und Renderer-Version als kanonisches, unveränderbares JSON mit Prüfsumme; gleicher Input ergibt bytegleich dasselbe Manifest; SVG-Timeline-Vorschau; VPS-Filmlauf schreibt das Manifest vor dem Rendern ([Doku](../video/render-manifest-060.md)) |
| **061** | 8–10-Minuten-Benchmark auf VPS fahren | [#85](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/85) | **Abgeschlossen (27.11.2026):** 9,68-min-Benchmark auf dem VPS im ersten Durchlauf PASS – 115 min bei 0,5 CPU, MemAvailable min. 2771 MiB, 519 MB, kein OOM (PR #248; [Benchmark](../video/vps-benchmark-061.md)) |
| **062** | Render-Fehlerkorrektur und Wiederaufnahme implementieren | [#86](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/86) | **Zur Abnahme (DEC-093):** Streaming-Renderer und Fingerabdruck-Wiederaufnahme (PR #248) plus Teile-Manifest mit SHA-256 (nur geprüfte Teile werden übernommen), Fehlerklassen mit Wiederholung nur für Wiederholbares (Timeout, disk full, Abbruch, Download); VPS-Filmlauf mit 2 Versuchen; CI-Nachweis mit beschädigtem und fremdem Teil sowie disk full, Film bitgleich; Film und Quittung nur nach bestandenen Prüfungen ([Renderer](../video/scene-renderer-v1.md)). Szenen-Renders über die DB-Queue folgen mit dem Szenen-Worker (M06+) |
| **063** | Video-Engine-Qualitätsgate abnehmen | [#87](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/87) | **Abgeschlossen (12.12.2026, DEC-081):** 10,07-min-Hurrikanfilm v2g (Gemini-Stimme Kore) auf dem neuen VPS gerendert und vom Betreiber abgenommen („gefällt mir sehr gut … sehr zufrieden“); [Abnahmebericht 2](../film/hurricanes-9min-review-2.md), [Produktion](../film/hurricanes-9min-production.md). Feinschliff (Tempo, einzelne Clip-Sekunden) später |

## M05 – Öffentliche Videothek und Admin-Grundoberfläche (064–074)

**Abnahmetor laut Roadmap:** Öffentliche Seite zeigt nur freigegebene Videos; Admin-Dashboard und Wizard-Navigation sind benutzbar und persistieren Zustand.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **064** | Routen- und Zugriffstrennung prüfen | [#88](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/88) | **Abgeschlossen (13.12.2026, DEC-085):** Zugriffsvertrag, statischer Routen-Test in `pnpm test` und Laufzeit-Test gegen den Produktions-Build (243 Prüfungen); Proxy prüft die DB-Sitzung; Web-Container mit Server-UID (DEC-082); Langfilme bis 1,5 GiB (DEC-083); Player-Link für importierte Filme (DEC-084). Auf dem VPS eingerichtet, v2g-Film bitgleich importiert und vom Betreiber im Admin-Player abgenommen („klappt alles“) ([Nachweis](../security/route-access-064.md)) |
| **065** | Minimalistische öffentliche Startseite gestalten | [#89](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/89) | **Abgeschlossen (13.12.2026, DEC-086):** vom Betreiber auf dem VPS abgenommen („passt alles“); Logo, Claim, Raster nur veröffentlichter und rechtegeprüfter Filme, leerer Zustand, neutraler Hinweis bei Datenbankausfall; Browser-Test mit Screenshots im CI ([Doku](../product/public-start-page-065.md)) |
| **066** | Video-Detailseite und Player bauen | [#90](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/90) | **Zur Abnahme (DEC-087):** `/videos/<slug>` mit HTML5-Player, Poster/Ersatzbild und WebVTT-Untertiteln; Medien-Routen mit Range; CI-Nachweis: synthetisches MP4 spielt in Chrome auf Desktop und iPhone ([Doku](../product/public-video-page-066.md)) |
| **067** | Videometadaten und Sichtbarkeit modellieren | [#91](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/91) | **Zur Abnahme (DEC-088):** Beschreibung, Sprache, Poster; Veröffentlichungsregeln als DB-Constraints; Dienst für Metadaten/Bereit/Veröffentlichen/Zurückziehen mit Audit (noch ohne Web-Zugang, M12); Nachweis: unveröffentlicht weder im Raster noch per URL ([Doku](../product/video-publication-067.md)) |
| **068** | Admin-Dashboard mit Projektliste bauen | [#92](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/92) | **Zur Abnahme (DEC-099):** `/admin`-Dashboard mit „+ Create New Video“ (legt nur einen Entwurf an, 0 Render-Jobs) und Projektkarten mit Thema, Status, letzter Änderung, Rendertempo, Freigabestufe und Schnellzugriff. Im Browser auf Desktop und Mobil geprüft ([Doku](../product/admin-dashboard-068.md)) |
| **069** | Wizard-Rahmen mit sieben Schritten implementieren | [#93](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/93) | **Zur Abnahme (DEC-100):** Studio `/admin/projects/<id>/studio/<schritt>` mit sieben Schritt-URLs, Seitenleiste und Vor/Zurück. Schrittwechsel ohne vollständige Seitenneuladung, im Chromium-Test nachgewiesen; `/wizard` leitet weiter ([Doku](../product/studio-069.md)). |
| **070** | Schrittsperren und transparente Voraussetzungen anzeigen | [#94](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/94) | **Zur Abnahme (DEC-101):** Jeder Schritt nennt seine fehlende Eingabe. Die Seitenleiste zeigt den Stand, alle Schritte bleiben erreichbar. „Submit“ und „Start render“ sind gesperrt und nennen ihre Gründe. Die Render-Checkliste listet Eingaben, Einreichungen, Medienrechte und Freigaben, jeweils mit Link zum Schritt ([Doku](../product/studio-gating-070.md)). |
| **071** | Formular-Autosave und Versionshinweise integrieren | [#95](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/95) | **Zur Abnahme (DEC-102):** Speicheranzeige saved/saving/unsaved/error/conflict mit „Last saved“. Versionen beim Einreichen und per „Save as version“, mit „Restore“. Vor jedem Studio-Wechsel wird zuerst gespeichert, beim Schließen per keepalive. Nach einem Reload sind die letzte gespeicherte Fassung, ihre Revision und die Versionen sichtbar. Gesperrte Buttons sind eindeutig gestrichelt ([Doku](../product/studio-autosave-071.md)). |
| **072** | Benutzerfreundliche Fehler- und Leerlaufzustände vorsehen | [#96](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/96) | **Zur Abnahme (DEC-103):** gemeinsame `<UiState>`-Bibliothek mit 11 Zuständen, darunter Sitzung abgelaufen, Dienst und Anbieter nicht erreichbar, keine Treffer, fehlende Medien, ungültige Quelle und Renderfehler. Jeder Zustand hat eine nächste Aktion; Übersicht unter `/admin/ui-states`. Bei API-Fehlern bleibt das Studio steuerbar, im Chromium-Test mit 503 und 401 nachgewiesen ([Doku](../product/ui-states-072.md)). |
| **073** | Responsivität, Tastaturbedienung und Kontraste prüfen | [#97](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/97) | **Zur Abnahme (DEC-104):** automatischer Review in der CI. 7 Tastatur-Aufgaben ohne Maus mit sichtbarem Fokus an jedem Halt, 8 Kernansichten in 1440/1024/768 ohne horizontales Scrollen, axe-core WCAG 2.1 A/AA mit 0 Verstößen. Akzent-Kontrast im hellen Modus korrigiert ([Review](../quality/ui-review.md)). |
| **074** | UI-Integration mit Demo-Projekt abnehmen | [#98](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/98) | **Zur Abnahme (DEC-105):** Ein Demo-Projekt läuft in Chrome durch Dashboard, Studio (7 Schritte, Gating), Renderansicht, Veröffentlichung und Rückzug; der Fehlzugriff wird wiederholt geprüft. Behoben: Die Renderansicht zeigte den Veröffentlichungsstatus fest als „unpublished“ ([Gate](../quality/ui-gate.md)). |

## M06 – News Sources – dauerhaft gepflegtes Quellenregister (075–084)

**Abnahmetor laut Roadmap:** Mindestens vier freigegebene, aktivierbare Quellen liefern regelmäßig normalisierte Nachrichten mit Abrufprotokoll.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **075** | Quellenmodell entwerfen | [#99](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/99) | **Zur Abnahme (DEC-106):** Tabelle `news_sources` mit Name, Typ RSS/API, Basis-URL, Schlüssel-Referenz, aktiv, Intervall, Nutzungsauflagen und letztem Erfolg. Schlüssel werden nur per Namen referenziert; Validierung, Datenbank-CHECK und DTO verhindern Klartext ([Doku](../product/sources-075.md)). |
| **076** | Quellen-Verwaltungsoberfläche bauen | [#100](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/100) | **Zur Abnahme (DEC-107):** Quellenregister in Studio-Schritt 2 mit Karten (Typ, Status, letzter Abruf, Schlüssel nur als Name), Test, Aktivieren/Deaktivieren, Bearbeiten und Hinzufügen; Warnungen in Klartext. Für alle Videos gemeinsam, nichts pro Video ([Doku](../product/sources-076.md)). |
| **077** | RSS-Adapter und Parser implementieren | [#101](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/101) | **Zur Abnahme (DEC-108):** `@bluedotatlas/providers/rss` liest RSS 2.0, RSS 1.0 und Atom. Normalisiert werden Canonical URL, UTC-Datum, reiner Text und ein Dedupe-Schlüssel. Zeichensätze, Redirects, ETag/Last-Modified, Größen- und Zeitgrenzen und feste Fehlercodes sind abgedeckt. Testfeeds liefern normalisierte Einträge, ein erneuter Abruf ergibt keine Dubletten ([Doku](../product/rss-adapter-077.md)). |
| **078** | NASA Earth Observatory als Pilotquelle anbinden | [#102](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/102) | **Zur Abnahme (DEC-109):** Eingebaute Quelle mit offiziellem Feed `science.nasa.gov/feed/earth-observatory/image-of-the-day` (Umzug von earthobservatory.nasa.gov dokumentiert). Feldzuordnung mit Filter auf Earth-Observatory-Seiten. „Test“ zeigt aktuelle Einträge mit Originallink und Datum; live geprüft am 13.12.2026 ([Doku](../product/nasa-earth-observatory-078.md)). |
| **079** | NOAA-Feed(s) hinzufügen | [#103](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/103) | **Zur Abnahme (DEC-110):** NOAA Ocean Facts (Ozean) und NOAA GFDL News (Klima) als eigene eingebaute Quellen mit Quellen-ID und Themenbereich. Einträge sind nach Thema filterbar (Code und Register) und vermischen sich nicht. Nicht nutzbare NOAA-Feeds sind mit Grund dokumentiert; Wetter ist noch offen ([Doku](../product/noaa-079.md)). |
| **080** | USGS-/ESA-/Copernicus-Adapter prüfen und ergänzen | [#104](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/104) | **Zur Abnahme (DEC-111):** USGS „Significant earthquakes (30 days)“ als eingebaute Atom-Quelle (Thema Erde, gemeinfrei, Credit U.S. Geological Survey), live geprüft in der CI. ESA und Copernicus geprüft, aber erst nach bestätigten Nutzungsbedingungen aktivierbar ([Doku](../product/usgs-esa-copernicus-080.md)). |
| **081** | Benutzerdefinierte RSS-Quellen sicher hinzufügen | [#105](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/105) | **Zur Abnahme (DEC-112):** SSRF-Schutz für eigene Feeds: statische URL-Regeln, Prüfung aller aufgelösten Adressen, jedes Redirect-Ziel vorab und erneute Prüfung beim Verbindungsaufbau (gegen DNS-Rebinding). Größen-, Zeit- und Inhaltstyp-Grenzen gelten weiter. Der Add-Source-Dialog weist private Ziele mit Begründung ab; eigene RSS-Quellen sind live testbar ([Doku](../product/custom-rss-081.md)). |
| **082** | API-Key-Speicherung und Provider-Test schaffen | [#106](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/106) | **Zur Abnahme (DEC-113):** Credential-Dienst: Schlüssel nur als Server-Umgebung (`BDA_SOURCE_…`), Test nur gegen geprüfte Anbieter (NASA Open APIs) mit Status valid/invalid/missing/rate_limited, Dauer und Kontingent. Ein ungültiger Schlüssel wird erkannt; kein Schlüsselwert in Antworten oder Seite ([Doku](../product/credentials-082.md)). |
| **083** | Scheduler, Quoten und Retry-Strategie implementieren | [#107](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/107) | **Zur Abnahme (DEC-114):** Abruf-Worker mit Lease je Quelle (`SKIP LOCKED`), Abrufprotokoll und Dublettensperre in der Datenbank; Back-off mit Retry-After und 24-h-Deckel; höchstens 10 Quellen je Durchlauf. Zwei parallele Worker erzeugen nachweislich keine doppelten Importe ([Doku](../product/ingestion-083.md)). |
| **084** | Quellen-Monitoring und Änderungsprotokoll ergänzen | [#108](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/108) | **Zur Abnahme (DEC-115):** `/admin/sources` mit Zustand, letztem Erfolg, Dauer, Fehlercode, nächster Prüfung, Abrufprotokoll und Erkennung von Formatwechseln. Dashboard-Alarm bei fehlschlagenden oder überfälligen Quellen, ausdrücklicher Hinweis bei unlesbarem Protokoll; der Rest des Systems läuft weiter ([Doku](../product/source-health-084.md)). |

## M07 – Discover Topics – Recherche und Faktenbasis (085–096)

**Abnahmetor laut Roadmap:** Ein gewähltes Topic besitzt belegte Kernaussagen, unabhängige Quellenbewertung und eine nachvollziehbare Eignungsentscheidung.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **085** | Normalisiertes Nachrichtenmodell ergänzen | [#109](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/109) | **Zur Abnahme (13.12.2026, DEC-116):** NewsItem in `source_entries` mit Herausgeber-ID, Sprache, Update-Zeit, Credit, nur Metadaten sowie erstem und letztem Abruflauf (Migration 0007); Admin-API `GET /api/v1/news-items` und `/<id>` mit vollständiger Herkunft ([Doku](../product/news-items-085.md)) |
| **086** | Meldungen nach Ereignis zusammenführen | [#110](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/110) | **Zur Abnahme (13.12.2026, DEC-117):** deterministischer Topic-Clustering-Service aus Zeitfenster, Ort, Ereignistyp, benanntem Ereignis, Institution, Schlüsselbegriffen und TF-IDF-Ähnlichkeit; harte Trennregeln, Begründung je Mitglied, Fast-Treffer je Cluster; Tabellen `topic_clusters`/`topic_cluster_members` (Migration 0008), Neuaufbau im Worker, Admin-API `GET /api/v1/topic-clusters` ([Doku](../product/topic-clustering-086.md)) |
| **087** | Übernommene Pressemitteilungen als gemeinsame Ursprünge erkennen | [#111](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/111) | **Zur Abnahme (13.12.2026, DEC-118):** Source-Independence-Report je Ereignis-Cluster: kanonischer Link, Herausgeber, Zuschreibung („according to NASA“) und gemeinsame Textfragmente fassen Meldungen zu Ursprüngen zusammen; Bestätigungen = unabhängige Ursprünge, mit kanonischem Element und Begründung je Meldung; in der Cluster-API ([Doku](../product/source-independence-087.md)) |
| **088** | Topic-Kategorien und Ortsbezug normalisieren | [#112](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/112) | **Zur Abnahme (13.12.2026, DEC-119):** Topic-Taxonomy mit sieben Kategorien (mit Begründung, Primärkategorie) und Ortsbezug (Orte mit ISO-Code und Mittelpunkt, Ortskette, Kartenpunkt aus Text oder Ort, Ausdehnung, Zeitraum); Migration 0009; API-Filter `category=` und `place=` ([Doku](../product/topic-taxonomy-088.md)) |
| **089** | Eignung für 8–10 Minuten bewerten | [#113](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/113) | **Zur Abnahme (13.12.2026, DEC-120):** Topic-Scorecard mit sechs begründeten Teilwerten (Neuigkeit, Erklärwert, Daten, Visualisierbarkeit, Quellenlage, ethische Sensibilität), nachrechenbarem Gesamtwert, Warnungen und dem Hinweis „not a measure of truth“; API `sort=score` ([Doku](../product/topic-scorecard-089.md)) |
| **090** | Claim-/Evidence-Datenmodell schaffen | [#114](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/114) | **Zur Abnahme (13.12.2026, DEC-121):** `claims` und `claim_evidence` (Migration 0010) mit Quelle, genauer Fundstelle, Datum, Prüfstatus, Konfidenz und Widersprüchen; Kennzahlen brauchen Primärbeleg oder sichtbare Unsicherheitsmarkierung, sonst 409; Belege werden nur zurückgezogen; API `/api/v1/claims` ([Doku](../product/claims-evidence-090.md)) |
| **091** | Primärdaten und Veröffentlichungsdaten auseinanderhalten | [#115](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/115) | **Zur Abnahme (13.12.2026, DEC-122):** Messzeitraum (`observedAt`…`observedUntil`), Publikations-, Aktualisierungsdatum und Datenstand getrennt erfasst (Migration 0011); jede Aussage wird als neue Beobachtung, jüngere Messung, ältere Messreihe, Prognose oder undatiert eingeordnet, mit Warnung `old_data_newly_published` und Skriptformulierung; Datenstand-Zeilen je Herausgeber für Skript und Abspann ([Doku](../product/research-dates-091.md)) |
| **092** | Widersprüche und wissenschaftliche Unsicherheit kennzeichnen | [#116](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/116) | **Zur Abnahme (13.12.2026, DEC-123):** Research-Review je Aussage: bestätigt, eingeschränkt, unklar oder blockiert, mit Gründen; spektakuläre Formulierungen ohne Primärbeleg sind blockiert und können nicht `supported` werden (409), bestätigt erst mit zwei unabhängigen Herausgebern; abweichende Zahlen je Quelle (`reportedValue`, Migration 0012) und Widersprüche werden aufgeführt ([Doku](../product/research-review-092.md)) |
| **093** | Recherchebericht pro Topic generieren | [#117](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/117) | **Zur Abnahme (13.12.2026, DEC-124):** `research-brief.v1` aus Topic und geprüften Aussagen: Lage, Chronologie, 5–10 Fakten mit Quellen und Datierung, offene Fragen, nicht verwendete (blockierte) Aussagen, Quellen, Bildideen, Dramaturgie, Datenstand und Bereitschaft; als JSON und Markdown (`/api/v1/topic-clusters/<id>/brief`) und als Ansicht `/admin/topics/<id>/brief` ([Doku](../product/research-brief-093.md)) |
| **094** | Discover-Topics-Oberfläche bauen | [#118](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/118) | **Zur Abnahme (13.12.2026, DEC-125):** Studio-Schritt 3 mit Topic-Karten (Titel, Summary, Kategorien, Ort, Quellfamilien, Eignung, Ampel Go/Check first/Not yet), Kategorie-Filter und Sortierung, Details mit Scorecard-Begründungen und Research-Brief-Link, Vergleich von bis zu drei Topics und verbindlichem „Select Topic“ (Migration 0013, auditiert, in Review gesperrt) ([Doku](../product/discover-topics-094.md)) |
| **095** | Topic-Auswahl und Quellen-Snapshot einfrieren | [#119](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/119) | **Zur Abnahme (13.12.2026, DEC-126):** „Select Topic“ friert Snapshot v1 ein (Brief, Aussagen, Meldungen, Datenstand; SHA-256 über kanonisches JSON); Tabelle `topic_snapshots` per Trigger unveränderlich (Migration 0014); spätere Nachrichten erscheinen als Änderungen, „Accept updates“ friert die nächste Version ein, in Review gesperrt; API `/api/v1/projects/<id>/topic/snapshots` ([Doku](../product/topic-snapshot-095.md)) |
| **096** | Research-Validierung mit Testfällen absichern | [#120](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/120) | **Zur Abnahme (13.12.2026, DEC-127):** `tests/research/` mit sechs Fixtures (Repost, Korrektur, Ereignis an mehreren Orten, falsche Zahl, alte Meldung, fehlende Quelle) und exakten Erwartungen an Cluster, Ursprünge, Warnungen, Ampel und Review-Urteile, in `pnpm test`; zwei gefundene Schwächen behoben (`cluster-086-v2`: gleicher Sturmname schlägt Ortsregel; `review-092-v2`: „wettest storm ever“) ([Doku](../product/research-validation-096.md)) |

## M08 – Media Library – Suche, Auswahl und Rechtekette (097–110)

**Abnahmetor laut Roadmap:** Mediengalerie mit Upload, Providern, Checkbox-Auswahl, Vorschau und harten Lizenzsperren funktioniert; Szene-spezifische Nachsuche ist möglich.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **097** | Asset-Datenmodell mit Rechtefeldern schaffen | [#121](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/121) | **Zur Abnahme (13.12.2026, DEC-128):** `media_assets` (Provider, Herkunft, Urheber, Typ, Länge, Auflösung, SHA-256) und append-only `asset_licenses` (Status, Rechtsgrundlage, Lizenz/Version/Link/Text, Credit, Auflagen, Einsatzkontexte, Dateiversion, Prüfdatum, Ablauf, Begründung; Migration 0015); `rightsGate` sperrt fail-closed: ohne dokumentierten Rechte-Status, bei anderer Dateiversion, nicht abgedecktem Kontext oder Ablauf; `cleared` ohne vollständigen 014-Datensatz lehnt auch die Datenbank ab; API `/api/v1/media-assets` ([Doku](../product/media-assets-097.md)) |
| **098** | Gemeinsame Provider-Schnittstelle für Medien definieren | [#122](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/122) | **Zur Abnahme (13.12.2026, DEC-129):** `packages/providers/src/media`: Adapter-Schnittstelle (Search, Details, LicenseInfo, Preview, Download, Quota), typisierte Fehler, bounded HTTP mit Host-Allowlist auch für Redirects und SHA-256 beim Download; `MediaRegistry` schaltet Provider per `BDA_MEDIA_PROVIDERS_DISABLED` ab, `searchAll` liefert die übrigen Provider unverändert; Provider-Lizenzen werden nur als `unreviewed`-Vorschlag übernommen ([Doku](../product/media-providers-098.md)) |
| **099** | NASA Image/Video Library anbinden | [#123](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/123) | **Zur Abnahme (13.12.2026, DEC-130):** NASA-Adapter `nasa_images` über die offizielle API (images-api.nasa.gov, Dateien von images-assets.nasa.gov) mit Metadaten und Auflösungen; Nutzungsbedingungen am 13.12.2026 geprüft; Drittmaterial-Erkennung schlägt `unknown` vor, das nicht freigegeben werden kann; `/admin/media` zeigt Vorschau und Originallink, Details, Lizenzhinweise und Import als `unreviewed`; Live-Check im CI ([Doku](../product/nasa-images-099.md)) |
| **100** | Pixabay-Fotos und Videos anbinden | [#124](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/124) | Backlog |
| **101** | Wikimedia Commons als geprüfte Ergänzung anbinden | [#125](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/125) | Backlog |
| **102** | Pexels nur als optionalen Provider vorsehen | [#126](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/126) | Backlog |
| **103** | Eigenen Medien-Upload sicher implementieren | [#127](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/127) | Backlog |
| **104** | Große Galerie mit Filtern und Preview bauen | [#128](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/128) | Backlog |
| **105** | Medien-Download und lokalen Cache verwalten | [#129](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/129) | Backlog |
| **106** | Rechte-Workflow und Blockierregeln implementieren | [#130](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/130) | Backlog |
| **107** | Topic-basierte erste Mediensuche einbauen | [#131](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/131) | Backlog |
| **108** | Szenenspezifische zweite Suche implementieren | [#132](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/132) | Backlog |
| **109** | Medienabdeckung und Wiederholungen sichtbar machen | [#133](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/133) | Backlog |
| **110** | Automatische Vorauswahl und manuelle Überschreibungen absichern | [#134](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/134) | Backlog |

## M09 – Script Studio – belegtes Drehbuch mit Szenen (111–121)

**Abnahmetor laut Roadmap:** Skript lässt sich abschnittsweise generieren, editieren und freigeben; jede wichtige Aussage ist zu ihrem Beleg rückverfolgbar.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **111** | Dokumentarische Dramaturgie als Template definieren | [#135](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/135) | **Zur Abnahme (13.12.2026, DEC-131):** Template mit sechs Abschnitten (Hook, Kontext, Ereignis, Wissenschaft, Folgen, Fazit), Zweck, Mindeststoff, Zeitbudget und erlaubten Ausnahmen; das Budget folgt dem vorhandenen Stoff (2,1 Wörter/s gemessen), dünne Themen werden Kurzform oder abgelehnt, nie gestreckt ([Doku](../editorial/script-structure.md)) |
| **112** | Skript- und Szenenmodell implementieren | [#136](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/136) | **Zur Abnahme (13.12.2026, DEC-132):** `script.v1` mit Abschnitten, Sprechertext-Segmenten, Visual-/Animation-Intents, Belegreferenzen und erwarteter Dauer; Regie im Sprechertext wird abgelehnt; Textänderung betrifft nur das Segment und setzt nur dessen Abschnitt auf „neu prüfen“; Versionen append-only, an TopicSnapshot gebunden, ohne verlorene Änderungen; Admin-API ([Doku](../editorial/script-model.md)) |
| **113** | LLM-Adapter mit Promptversionierung entwickeln | [#137](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/137) | **Zur Abnahme (13.12.2026, DEC-133):** `@bluedotatlas/providers/llm` mit austauschbarem Modell (Gemini-Adapter, Fixture), versionierten Prompts mit Hash, Zeitlimit, Wiederholung und typisierten Fehlern; jede Generierung append-only in `llm_generations` mit Prompt, Modellversion, Eingabe, Tokens, Kosten und Fassung; Budgetregel 016 (Freigabe ab 1 €, Monatstopf); generierte Skriptversionen müssen ihre Generierung nennen ([Doku](../editorial/llm-adapter.md)) |
| **114** | Recherche-Brief zu Gliederung erzeugen | [#138](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/138) | **Zur Abnahme (13.12.2026, DEC-134):** `outline.v1` mit Kapiteln (Abschnitt, Zweck, These, Claims, Kernaussagen, Bildmöglichkeiten) aus dem eingefrorenen Brief: Entwurf ohne Modell, LLM-Gliederung über 113 (nur Brief-Inhalt, strenges Parsen) und manuelle Bearbeitung; Prüfung blockiert Kapitel ohne Zweck/Claim und erfundene Claims; Versionen append-only ([Doku](../editorial/outline.md)) |
| **115** | Beleggebundene Sprechertexte generieren | [#139](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/139) | **Zur Abnahme (13.12.2026, DEC-135):** Skriptentwurf nur aus geprüfter Gliederung und Brief-Fakten (Prompt `script.draft` 1.0); deterministische Prüfung je Segment: nicht belegte oder falsch zugeordnete Zahlen und Monate, unbekannte Claims, als Tatsache formulierte offene Fragen, unbelegte Fakten und Übertreibung; betroffene Abschnitte werden zur Revision markiert ([Doku](../editorial/narration.md)) |
| **116** | Szenenweise Visual- und Animation-Intents ableiten | [#140](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/140) | **Zur Abnahme (13.12.2026, DEC-136):** Visual- und Animation-Intents je Segment (Bildtyp, Motiv, Daten- und Quellenbedarf, Tempo, Ersatzbilder nach 051) regelbasiert und kostenlos abgeleitet; Hand-Intents bleiben; Prüfung: jede Szene hat eine visuelle Aufgabe, Texttafeln sind kein Standard; Export `visual-intents.v1` ([Doku](../editorial/visual-intents.md)) |
| **117** | Laufzeit anhand Sprechtext realistisch schätzen | [#141](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/141) | **Zur Abnahme (13.12.2026, DEC-137):** Laufzeit aus Wortzahl, Stimmtempo und Pausen, kalibriert am abgenommenen 10-Minuten-Film (Abweichung < 3 %); Abschnittsbudgets; bei dünnem Stoff Warnung statt Aufblähen, Hinweise nur auf ungenutzte geprüfte Claims, nie Füllfakten ([Doku](../editorial/script-duration.md)) |
| **118** | Quellen- und Konsistenzprüfung implementieren | [#142](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/142) | **Zur Abnahme (13.12.2026, DEC-138):** `ScriptFactCheck` gegen Brief und Gliederung: falsche oder fremde Zahlen und Daten, Einheitenfehler, widersprüchliche Werte, unbelegte Sätze, Claims ohne (Primär-)Quelle, fehlende Einschränkungen, Wiederholungen; stabile Befund-IDs; Entscheidungen Fehlalarm/Wird behoben/Akzeptiert append-only und auditiert (Migration 0019), Issues nie „akzeptiert“; API `/api/v1/projects/<id>/script/fact-check` ([Doku](../editorial/fact-check.md)) |
| **119** | Skripteditor mit Abschnittsregeneration bauen | [#143](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/143) | **Zur Abnahme (13.12.2026, DEC-139):** Studio-Schritt 5 mit Szenenliste (Sprechertext, Visual-Intent, Dauer, Belege, Fakten-Befunde), Text bearbeiten, Szene freigeben/wieder öffnen, einzelne Szene neu generieren, frühere Fassungen ansehen; Speicher-Schutz `approvalViolations` verhindert, dass andere freigegebene Szenen geändert oder entfernt werden ([Doku](../editorial/script-editor.md)) |
| **120** | Skriptfreigabe und Änderungsfolgen festlegen | [#144](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/144) | **Zur Abnahme (13.12.2026, DEC-140):** ScriptApproval an Fassung und Inhalts-Hash gebunden (nur mit freigegebenen Szenen und ohne offene Fakten-Issues, Widerruf mit Begründung); Stimme, Medien und Render melden ihren Fingerabdruck und werden bei Text-, Regie- bzw. Skriptänderung abgeleitet „Recheck“, altes Voice-Audio nie für neuen Text (Migration 0020) ([Doku](../editorial/script-approval.md)) |
| **121** | Langform-Tests mit drei Themen durchführen | [#145](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/145) | **Zur Abnahme (13.12.2026, DEC-141):** Pilot mit drei Themen durch die M09-Pipeline: Hurrikan Polo als quellentreue Langform (9,7 min), sehr starkes El Niño 2026/27 begründet als Kurzform (4,3 min), Todeszone 2026 als Langform abgelehnt (1,9 min, Medienengpass); Handprüfung fand Zuspitzungen ohne Zahl, Hedge-Liste erweitert; ohne echten Modellaufruf ([Bericht](../quality/script-pilot.md)) |

## M10 – Voice Studio – Stimme, Timing und Audioqualität (122–129)

**Abnahmetor laut Roadmap:** Mindestens zwei zulässig verwendbare Stimmen mit hörbarer Vorschau; vollständiges Audio ist zeitlich dem Szenenplan zugeordnet.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **122** | TTS-Provider und Stimmrechtsregeln definieren | [#146](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/146) | Backlog |
| **123** | Stimmenkatalog und Presets erstellen | [#147](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/147) | Backlog |
| **124** | Voice-Preview mit eigenem Skript bauen | [#148](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/148) | Backlog |
| **125** | Ausspracheglossar für Wissenschaftsbegriffe anlegen | [#149](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/149) | Backlog |
| **126** | Abschnittsweise Audiogenerierung implementieren | [#150](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/150) | Backlog |
| **127** | Lautheit, Stille und Audiotechnik prüfen | [#151](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/151) | Backlog |
| **128** | Wort-/Segment-Zeitmarken und Untertitel erstellen | [#152](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/152) | Backlog |
| **129** | Voice-Freigabe und Timing-Update ins Projekt integrieren | [#153](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/153) | Backlog |

## M11 – Vollständigen Produktions-Wizard verbinden (130–139)

**Abnahmetor laut Roadmap:** Ein Projekt durchläuft alle sieben Schritte ohne manuelle Datei- oder Codebearbeitung; das fertige MP4 ist im Admin abrufbar.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **130** | Projekt-Zustandsautomat verbindlich machen | [#154](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/154) | Backlog |
| **131** | Wizard Schritt 1 mit echtem Projektlebenszyklus verbinden | [#155](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/155) | Backlog |
| **132** | News Sources als globale Einstellungen einbinden | [#156](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/156) | Backlog |
| **133** | Topic-Auswahl an Research-Snapshot binden | [#157](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/157) | Backlog |
| **134** | Media- und Skript-Reihenfolge sauber koordinieren | [#158](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/158) | Backlog |
| **135** | Scene Director nach Script/Voice ausführen | [#159](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/159) | Backlog |
| **136** | Preflight-Seite vor Video Production aufbauen | [#160](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/160) | Backlog |
| **137** | Rendersteuerung und Fortschritt integrieren | [#161](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/161) | Backlog |
| **138** | Freigabe- und Rücksprunglogik testen | [#162](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/162) | Backlog |
| **139** | End-to-End-Pfad mit einem echten Thema testen | [#163](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/163) | Backlog |

## M12 – Qualitätssicherung, Sicherheit und Veröffentlichung (140–150)

**Abnahmetor laut Roadmap:** Drei vollständige Testproduktionen sind geprüft; Veröffentlichung ist ausschließlich nach manueller Freigabe möglich.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **140** | Publikationsstatus und manuellen Freigabeknopf umsetzen | [#164](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/164) | Backlog |
| **141** | Titel, Thumbnail und Beschreibung vorbereiten | [#165](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/165) | Backlog |
| **142** | Quellen-/Lizenzexport pro Film erstellen | [#166](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/166) | Backlog |
| **143** | Aktualitätsprüfung direkt vor Publikation einbauen | [#167](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/167) | Backlog |
| **144** | Videoqualitäts-Scorecard und Review-Workflow bauen | [#168](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/168) | Backlog |
| **145** | Sicherheits-Härtung durchführen | [#169](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/169) | Backlog |
| **146** | Lade-, Speicher- und Render-Stresstests ausführen | [#170](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/170) | Backlog |
| **147** | Automatisierte Unit-/Integration-/E2E-Tests abrunden | [#171](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/171) | Backlog |
| **148** | Backup-Restore und Wiederanlauf wiederholen | [#172](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/172) | Backlog |
| **149** | Betriebsmonitoring und Kostenprotokoll erweitern | [#173](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/173) | Backlog |
| **150** | Drei echte Langfilm-Testläufe prüfen | [#174](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/174) | Backlog |

## M13 – Pilotbetrieb, Stabilisierung und V0.1-Abschluss (151–158)

**Abnahmetor laut Roadmap:** Mindestens fünf vollständige Pilotläufe sind dokumentiert; V0.1 ist verwendbar, überprüfbar und ohne automatische YouTube-Veröffentlichung.

| Roadmap-ID | Original-Aufgabe | GitHub-Issue | Umsetzungsstatus |
| --- | --- | --- | --- |
| **151** | Pilot-Backlog und Testthemen definieren | [#175](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/175) | Backlog |
| **152** | Fünf End-to-End-Produktionen durchführen | [#176](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/176) | Backlog |
| **153** | Filmische Schwächen nach Priorität beheben | [#177](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/177) | Backlog |
| **154** | Kostensicherheit und VPS-Leistung neu bewerten | [#178](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/178) | Backlog |
| **155** | Public Release Flow im Echtbetrieb prüfen | [#179](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/179) | Backlog |
| **156** | Handbuch für den täglichen Ablauf schreiben | [#180](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/180) | Backlog |
| **157** | Bekannte Grenzen und Roadmap V0.2 dokumentieren | [#181](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/181) | Backlog |
| **158** | Version V0.1 taggen und Abschlussgate abnehmen | [#182](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/182) | Backlog |

## Prüfung und Betrieb

- [x] 158 Roadmap-Titel aus der 28-seitigen PDF-Textfassung extrahiert und den 14 Original-Meilensteinen zugeordnet.
- [x] Bestehende GitHub-Issues 001–034 **nicht** dupliziert; 035–158 neu importiert.
- [x] Beide GitHub-Suchrichtungen zusammengeführt; **158/158 eindeutige IDs**, keine fehlenden oder doppelten Aufgaben.
- [x] Native GitHub-Meilensteine M00–M13 angelegt, **158/158 Issues zugeordnet und API-Rückprüfung PASS** ([Run #44441286199](https://github.com/whiteyOnTheMoon/BlueDotAtlas/actions/runs/44441286199)).
- [x] [PR #183](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/183) einschließlich GitHub-Milestone-Schreibwirkung ausdrücklich mit „Ok“ freigegeben, gemergt.

**Aufgabe 019 vollständig abgenommen (DEC-035):** [Issue #36](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/36); abgeschlossene Import-/Zuordnungsphase, **kein Film-/M01-Gate vorweggenommen**. Nächste Aufgabe ist **020 – Definition of Ready/Done und Dokumentationsregeln beschließen**.
