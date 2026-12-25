# 139 – Full-Wizard-Gate: Produktionslauf von „Create“ bis MP4

**Issue:** #163 · **Entscheidungen:** DEC-170, DEC-171, DEC-172, DEC-173, DEC-174, DEC-175, DEC-176, DEC-178, DEC-179, DEC-180 · **Status:** CI-Probelauf bestanden; echter Lauf auf dem VPS folgt nach dem Deployment

## Ziel

Ein Video wird ohne Codeeingriff vollständig produziert: Create → Sources → Topic → Media → Script → Voice → Render → MP4. Fehler und Zeitbedarf werden gemessen. Der Lauf ist im Admin nachvollziehbar dokumentiert.

## Produktionsprotokoll im Admin

Studio-Schritt 7 zeigt das Panel „Production log“ (`production-log-139-v1`). Es liest nur, was das System ohnehin speichert:

- Audit-Ereignisse
- LLM-Generierungen
- Narration-Takes
- Renderjobs

Je Phase (Create, Topic, Media, Script, Voice, Render) zeigt es:

- erste und letzte Aktion
- Dauer
- Anzahl Aktionen
- Fehlschläge
- bezahlte Kosten

Dazu kommen die Gesamtzeit von „Create“ bis zur ersten MP4, die reine Renderzeit und eine Zeitleiste. Den Inhalt liefern zwei Schnittstellen:

- `GET /api/v1/projects/<id>/production-log` (JSON)
- `?format=md` (Markdown, Knopf „Download log (Markdown)“)

## Probelauf in CI (`scripts/check-full-wizard-139.mjs`)

Der Lauf geht gegen den Produktionsbuild mit getrenntem Render-Worker. Feeds, LLM und TTS sind lokale Stand-ins (kein Netz, keine Kosten). Der Render ist echt (Scene V1, FFmpeg).

**Oberfläche:**

- „+ Create New Video“ öffnet den geführten Wizard; Thema und Titel werden dort gewählt (seit DEC-181)
- Quellenregister in Schritt 2
- „Extract facts“ und „Collect background knowledge“ in Schritt 3 der Expertenansicht (seit DEC-171/180: Fakten aus lokalen Meldungs- und Erklärseiten, Zitate gegen den Seitentext geprüft)
- „Start research“ im Wizard: vorhandene Meldungsfakten werden übersprungen, keine Seite wird doppelt gelesen, Snapshot v2 entsteht automatisch (seit DEC-181)
- „Write script“ und „Approve script“ im Wizard (seit DEC-182; vorher „Draft outline from the facts“ und „Write script with AI“ in Schritt 5, DEC-172)
- „Find media“ und „Use these media“ im Wizard, Anbieter abgeschaltet, Grafik-Fallbacks dokumentiert (seit DEC-183; vorher Fallbacks per API nach der Stimme)
- „Create narration“ und „Approve voice“ im Wizard, danach „Generate video →“: Szenenplan, Preflight und Render ohne weiteren Klick; Player und Produktionsprotokoll in Schritt 7 (seit DEC-184; vorher Take und Stimmfreigabe per API, „Save scene plan“ und „Generate Video“ von Hand)

**Admin-API mit der Sitzung des Redakteurs:** nur noch zum Nachprüfen der Ergebnisse und für die Stand-in-Antwort des LLM (Gliederung).

Während des Laufs gibt es keine Datenbankeingriffe. Vorbereitet werden nur die zwei synthetischen Feeds über den regulären Ingestion-Pfad.

Ergebnis lokal am 16.12.2026 (CI-Werte stehen im Artefakt `.tmp-full-wizard-139-qa/`):

| Schritt | Dauer |
| --- | --- |
| 1 Create | 0,2 s |
| 2 Sources | 0,3 s |
| 3 Topic (Auswahl, Faktenerfassung, Übernahme) | 1,2 s |
| 5 Script (Gliederung, Skript, Freigaben) | 0,6 s |
| 6 Voice (Take + Freigabe) | 0,4 s |
| 4 Media (Fallbacks; nach der Stimme, weil die Szenen erst dann feststehen, 134) | 0,1 s |
| 7 Render (Worker, 25,8 s Film) | 145 s |

- Produktionsprotokoll: vollständig, erste MP4 2,4 min nach „Create“, 22 Einträge, 0 Fehlschläge, 0,0065 € (synthetische Preise der Stand-ins).
- MP4: H.264 1920×1080 mit Audio.
- Prüfungen: Guards, 390 px, axe 0 serious.

Mit Faktenerfassung (DEC-171): 6 Fakten aus 2 Seiten (5 primär und bestätigt, 1 sekundär und ungeprüft), 2 erfundene bzw. abweichende Vorschläge verworfen, zweiter Lauf ohne neue Fakten, als Snapshot v2 mit 5 Fakten übergeben; Render 142,6 s, erste MP4 2,4 min nach „Create“.

**Gefundene und behobene Punkte beim Aufbau des Laufs:**

1. **Zu wenig Material:** Ein Thema mit nur einem Ereignisfakt wird bei der Gliederung abgelehnt („Event: needs at least 2 usable point(s)“). Das ist korrekt, dünne Themen werden nicht gestreckt (111). Für den Probelauf wurden zwei weitere belegte Fakten recherchiert.
2. **Tabellenbreite:** Die Phasentabelle verbreiterte bei 390 px die ganze Studio-Spalte. Behoben durch Umbruch statt `nowrap`.

## Echter Lauf auf dem VPS (nach dem Deployment)

Echtes Thema aus den aktiven Quellen, echte Gemini-Texte und -Stimme (Kore), eigene oder geklärte Medien, Render durch den Dienst `studio-render`. Ablauf:

1. Im Dashboard „+ Create New Video“ (Arbeitstitel, Sprache, Ziellänge).
2. Schritt 2: Quellen prüfen. Schritt 3: Topic wählen, „Extract facts“, Fakten prüfen, „Accept updates“.
3. Schritt 4: Mediensuche und Auswahl, Rechte bestätigen, Lücken mit begründetem Fallback.
4. Schritt 5: „Draft outline from the facts“ (oder „Write outline with AI“), „Write script with AI“, Szenen prüfen und freigeben, Skript freigeben.
5. Schritt 6: Stimmprobe, Take, Audio-QA, Freigabe.
6. Schritt 7: Szenenplan speichern, Preflight grün, „Generate Video“, Render abwarten, MP4 ansehen.
7. „Download log (Markdown)“ herunterladen und unten einfügen; Abweichungen und Fehler notieren.

Kosten: Die bezahlten Gemini-Aufrufe laufen über den gemeinsamen 25-€-Topf (016). Vor der Veröffentlichung werden die Rechte erneut geprüft; der Lauf veröffentlicht nichts.

### Erster Versuch (16.12.2026): Lücke gefunden

Thema „Drought“ (NASA Earth Observatory, „A Wet Turnaround for the Four Corners“). Der Research Brief meldete „Not ready: only 0 usable facts; a brief needs at least 5; no primary source“. Ursache: Für Fakten gab es nur die API (090), keine Oberfläche; der CI-Probelauf hatte sie über die API angelegt und die Lücke dadurch verdeckt. Behoben mit der automatischen Faktenerfassung (DEC-171, [Doku](../product/fact-extraction-139.md)).

### Zweiter Versuch (16.12.2026): zweite Lücke

Schritt 5 meldete „No script yet“, ohne einen Weg zum Skript anzubieten: Gliederung und erster Skriptentwurf gab es nur als API. Behoben mit dem Panel „Outline and draft“ (DEC-172). Zusätzlich lassen sich Faktencheck-Befunde im Editor als Fehlalarm markieren. Eine Durchsicht aller übrigen API-Aufrufe des Probelaufs ergab: Abschnitts- und Skriptfreigabe, Take, Stimmfreigabe und Medien-Fallbacks haben bereits Knöpfe.

Dritte Lücke: Die Skriptfreigabe meldete „2 open fact-check issue(s)“, ohne dass ein Befund zu sehen war. Befunde, die das ganze Skript betreffen (gleicher Fakt mit verschiedenen Zahlen, ein Fakt zu oft zitiert), hängen an keinem Segment und wurden nicht angezeigt. Außerdem scheiterte „False alarm“, weil der Knopf keine Begründung mitschickte. Behoben mit DEC-173.

Vierte Lücke: Im Voice Studio scheiterte ein Segment („failed“) ohne angezeigten Grund, „Resume take“ half nicht zuverlässig. Wahrscheinlich Drosselung durch den Sprachdienst oder das Zeitlimit des Tunnels bei vier Segmenten pro Anfrage. Behoben mit DEC-174: ein Segment pro Anfrage, Grund sichtbar, automatische Wiederholung mit Wartezeit.

Fünfte Lücke: Die Audio-QA blockierte ein sauber klingendes Segment mit „31 clicks or dropouts“. Die Klick-Regel hielt steile Zischlaute echter Sprache für Klicks. Behoben mit DEC-175 (Klick nur, wenn er weit aus seiner Umgebung herausragt).

Sechste Lücke: Danach blieben 3 „Klicks“ in einem sauber klingenden Segment und 3 Untertitel-Probleme (eine Zeile über 42 Zeichen in zwei Untertiteln, ein zu kurz eingeblendeter Satzrest). Behoben mit DEC-176: Bestätigung nach dem Anhören, korrigierter Zeilenumbruch, Zusammenlegen gequetschter Untertitel.

Siebte Lücke: Ein verbliebener Lesbarkeitsbefund der Untertitel blockierte die Stimmfreigabe, obwohl die Untertitel gar nicht in den Film gerendert werden. Behoben mit DEC-178: Untertitel-Befunde sind bei der Freigabe nur noch ein Hinweis.

Achte Lücke: Das Skript war viel kürzer, als die Gliederung plante (geplant ~4,2 min, gesprochen ~1:40), weil die KI pro Fakt nur einen Satz schrieb; außerdem kostete die Freigabe jeder Szene einzeln viel Zeit. Behoben mit DEC-179: Zielwortzahl pro Kapitel, ein Prompt, der Fakten erklärt und verbindet statt neue zu erfinden, automatisches Erweitern zu kurzer Szenen und „Approve all clean scenes“.

Neunte Lücke: Auch ein voll ausgeschriebenes Skript bleibt kurz, wenn nur Meldungsfakten da sind. Der Brief ließ höchstens 10 Fakten durch, und die Gliederung verteilte höchstens 3 auf „Context“ und 4 auf „Why it happened“. Behoben mit DEC-180: belegte Hintergrund-Fakten aus Erklärseiten von Instituten, Brief bis 30 Fakten, mehr Platz für Kontext und Mechanismen.

### Ergebnis des VPS-Laufs

_Noch offen – wird nach dem Deployment mit dem heruntergeladenen Produktionsprotokoll ergänzt._
