# 139 – Full-Wizard-Gate: Produktionslauf von „Create“ bis MP4

**Issue:** #163 · **Entscheidung:** DEC-170 · **Status:** CI-Probelauf bestanden; echter Lauf auf dem VPS folgt nach dem Deployment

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

- „+ Create New Video“
- Quellenregister in Schritt 2
- „Select Topic“ in Schritt 3
- „Save scene plan“, „Generate Video“, Player und Produktionsprotokoll in Schritt 7

**Admin-API mit der Sitzung des Redakteurs:** Das sind dieselben Endpunkte, die die Oberfläche nutzt:

- Research-Claims mit Belegen
- Gliederung, Skript, Visual-Intents
- Abschnitts- und Skriptfreigabe
- Take und Stimmfreigabe
- Medien-Fallbacks

Während des Laufs gibt es keine Datenbankeingriffe. Vorbereitet werden nur die zwei synthetischen Feeds über den regulären Ingestion-Pfad.

Ergebnis lokal am 16.12.2026 (CI-Werte stehen im Artefakt `.tmp-full-wizard-139-qa/`):

| Schritt | Dauer |
| --- | --- |
| 1 Create | 0,2 s |
| 2 Sources | 0,3 s |
| 3 Topic (Claims + Auswahl) | 1,0 s |
| 5 Script (Gliederung, Skript, Freigaben) | 0,6 s |
| 6 Voice (Take + Freigabe) | 0,4 s |
| 4 Media (Fallbacks; nach der Stimme, weil die Szenen erst dann feststehen, 134) | 0,1 s |
| 7 Render (Worker, 25,8 s Film) | 145 s |

- Produktionsprotokoll: vollständig, erste MP4 2,4 min nach „Create“, 22 Einträge, 0 Fehlschläge, 0,0065 € (synthetische Preise der Stand-ins).
- MP4: H.264 1920×1080 mit Audio.
- Prüfungen: Guards, 390 px, axe 0 serious.

**Gefundene und behobene Punkte beim Aufbau des Laufs:**

1. **Zu wenig Material:** Ein Thema mit nur einem Ereignisfakt wird bei der Gliederung abgelehnt („Event: needs at least 2 usable point(s)“). Das ist korrekt, dünne Themen werden nicht gestreckt (111). Für den Probelauf wurden zwei weitere belegte Fakten recherchiert.
2. **Tabellenbreite:** Die Phasentabelle verbreiterte bei 390 px die ganze Studio-Spalte. Behoben durch Umbruch statt `nowrap`.

## Echter Lauf auf dem VPS (nach dem Deployment)

Echtes Thema aus den aktiven Quellen, echte Gemini-Texte und -Stimme (Kore), eigene oder geklärte Medien, Render durch den Dienst `studio-render`. Ablauf:

1. Im Dashboard „+ Create New Video“ (Arbeitstitel, Sprache, Ziellänge).
2. Schritt 2: Quellen prüfen. Schritt 3: Topic wählen, Research-Fakten prüfen.
3. Schritt 4: Mediensuche und Auswahl, Rechte bestätigen, Lücken mit begründetem Fallback.
4. Schritt 5: Gliederung, Skript, Faktencheck, Freigabe.
5. Schritt 6: Stimmprobe, Take, Audio-QA, Freigabe.
6. Schritt 7: Szenenplan speichern, Preflight grün, „Generate Video“, Render abwarten, MP4 ansehen.
7. „Download log (Markdown)“ herunterladen und unten einfügen; Abweichungen und Fehler notieren.

Kosten: Die bezahlten Gemini-Aufrufe laufen über den gemeinsamen 25-€-Topf (016). Vor der Veröffentlichung werden die Rechte erneut geprüft; der Lauf veröffentlicht nichts.

### Ergebnis des VPS-Laufs

_Noch offen – wird nach dem Deployment mit dem heruntergeladenen Produktionsprotokoll ergänzt._
