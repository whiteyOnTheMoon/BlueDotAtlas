# 139 – Automatische Faktenerfassung

Stand: 16.12.2026 · DEC-171 · Issue [#163](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/163) (Nachtrag zum Full-Wizard-Gate)

Anlass: Beim ersten echten Lauf auf dem VPS blieb der Research Brief leer („only 0 usable facts“). Für Fakten gab es bis dahin nur die API (090), keine Oberfläche.

## Bedienung

Der Knopf **„Extract facts“** steht an zwei Stellen:

- in Studio-Schritt 3 unter dem gewählten Topic;
- auf der Research-Brief-Seite eines Topics (`/admin/topics/<id>/brief`).

Danach zeigt das Panel:

- neue Fakten, bestätigt oder ungeprüft, mit Art der Quelle;
- schon bekannte Fakten;
- verworfene Vorschläge mit Grund;
- gelesene Seiten;
- Kosten.

In Schritt 3 erscheinen die neuen Fakten als Änderung seit dem Snapshot. **„Accept updates as snapshot v…“** übergibt sie an Gliederung und Skript (095/133).

## Ablauf (`fact-extraction-139-v1`)

1. **Seiten wählen:** höchstens drei Meldungen des Topics. Seiten von Institutionen (087: NASA, NOAA, USGS, ESA, Copernicus …) kommen zuerst, sonst die neuesten.
2. **Lesen:** mit dem SSRF-Schutz eigener Feeds (081):
   - nur öffentliche Adressen, geprüft für die Startadresse, jede Weiterleitung und beim Verbindungsaufbau;
   - kein Wechsel von https auf http;
   - höchstens 3 MB, 15 s und 5 Weiterleitungen;
   - nur HTML.

   Navigation, Kopf- und Fußzeilen, Skripte und Formulare fallen weg. Übrig bleiben die Absätze des Artikels, höchstens 80 und 30 000 Zeichen je Seite. Seiten werden nur gelesen, nie gespeichert.
3. **Vorschlagen:** Das konfigurierte LLM bekommt die nummerierten Absätze. Es nutzt den Prompt `claims.extract` 1.0 aus der versionierten Prompt-Registry 113. Generierung, Kosten und Monatslimit laufen wie bei Gliederung und Skript; im Produktionsprotokoll stehen sie unter „Topic“. Es liefert je Fakt:
   - eine Aussage;
   - ein **wörtliches Zitat** aus einem Absatz;
   - Art, Wert und Einheit;
   - Beobachtungszeitraum.
4. **Prüfen** (deterministisch, ohne Modell). Ein Vorschlag wird verworfen, wenn eine dieser Regeln verletzt ist:
   - Das Zitat steht wirklich auf der Seite (Groß-/Kleinschreibung, Anführungszeichen und Leerraum vereinheitlicht). Steht es in einem anderen Absatz als angegeben, wird die Fundstelle korrigiert. Steht es nirgends, ist der Vorschlag erfunden.
   - Jede Zahl der Aussage und der Wert stehen im Zitat.
   - Ein Messwert hat einen Wert.
   - Datum im Format JJJJ-MM-TT, Zeitraum in der richtigen Reihenfolge.
   - Keine Dublette (auch gegen schon vorhandene Fakten des Topics).
   - Höchstens 12 Fakten.
5. **Speichern** wie von Hand angelegte Claims (090/092):
   - Die Aussage startet als `unverified`.
   - Der Beleg zeigt auf die Meldung, mit Fundstelle „paragraph N“, dem Zitat als Auszug (≤ 500 Zeichen, kein Volltext), Datum und gemeldetem Wert.
   - Eine **Seite der Ursprungsinstitution** gilt als Primärbeleg. Die Aussage wird dann `supported` und im Review „bestätigt“; spektakuläre Formulierungen mit nur einem Herausgeber werden „eingeschränkt“ (092).
   - Andere Seiten sind Sekundärbelege. Die Aussage bleibt `unverified` und geht nicht ins Skript.

## API

`POST /api/v1/topic-clusters/<id oder c-key>/facts/extract`, nur Admin, same-origin, JSON.

Body (optional):
- `projectId`: das Projekt, dem Kosten und Protokoll zugeordnet werden;
- `approvedMaxEur`: Freigabe ab 1 € (016).

| Antwort | Bedeutung |
| --- | --- |
| 201 | `{ created, duplicates, rejected, pages, costEur, generationId }` |
| 404 | Topic oder Projekt unbekannt |
| 409 | LLM aus oder nicht konfiguriert |
| 402 | Freigabe nötig oder Monatslimit erreicht |
| 422 | keine Seite lesbar (`no_page_text`, mit Grund je Seite) oder Modellantwort ungültig |

## Prüfung

- `packages/core/tests/fact-extraction-139.test.mjs` prüft:
  - Absatzextraktion;
  - Zitat- und Zahlenprüfung, Fundstellenkorrektur, Ablehnungsgründe;
  - Primär/Sekundär;
  - Seitenauswahl.
- `scripts/check-full-wizard-139.mjs` (CI, Produktionsbuild) läuft so:
  - Die Seiten kommen von einem lokalen Fixture-Server (`BDA_FACTS_TEST_PAGE_ORIGIN`, nur `http://127.0.0.1:<port>`).
  - Ergebnis: 6 Fakten aus 2 Seiten (5 primär/bestätigt, 1 sekundär/ungeprüft), 2 Vorschläge verworfen (erfundenes Zitat, falsche Zahl).
  - Ein zweiter Lauf erzeugt nichts Neues.
  - Übernahme als Snapshot v2; danach weiter bis zur MP4.

## Grenzen

- Das Modell kann Fakten **auslassen**; die Prüfung verhindert nur Erfundenes. Bei weniger als 5 nutzbaren Fakten bleibt der Brief „not ready“, dann hilft ein Topic mit mehr Meldungen oder ein weiterer Lauf nach neuen Meldungen.
- „Primär“ hängt allein am Host der Seite (087). Eine Agentur, die NASA-Daten zitiert, bleibt sekundär.
- Seiten, die Inhalte erst per JavaScript laden oder Bots sperren, liefern keinen Text (`no_text`, `http_error`).
- Die Aussagen sind englisch wie die Quellen.
- Kosten: ein LLM-Aufruf je Lauf, typisch unter 1 Cent mit Gemini 2.5 Flash.
- VPS: keine Migration; `web` muss neu gebaut werden. `web` hat bereits Internet (Netz `edge`).

## Hintergrundwissen (DEC-180)

Meldungen erzählen, was passiert ist. Für den erklärenden Teil des Films sammelt **Collect background knowledge** (Schritt 3, unter „Extract facts“) allgemeine Fakten aus Erklärseiten von Instituten: was das Phänomen ist, wie es funktioniert, wie man es misst, was es auslöst und wie es sich entwickelt.

- **Seiten, in dieser Reihenfolge:**
  1. eigene Seiten (bis zu 5, beliebige http(s)-Adressen);
  2. Vorschläge des LLM für dieses Thema (Prompt `background.pages` 1.0, Zweck `background_pages`). Es zählen nur Seiten von Instituten (087), zusätzlich `drought.gov` und `climate.gov` (beide NOAA);
  3. Standardseiten je Ereignistyp (`BACKGROUND_PAGES`, von Hand geprüft).
- Jede Seite wird wirklich gelesen. Es werden höchstens 10 versucht, bis 5 lesbare beisammen sind. Nicht erreichbare Vorschläge erscheinen mit ihrem Grund in der Liste. Scheitert der Vorschlags-Aufruf, geht es mit eigenen und Standardseiten weiter.
- **Fakten:** Prompt `claims.background` 1.0 (Zweck `background_facts`), höchstens 15. Es gilt dieselbe Zitat- und Zahlenprüfung wie für Meldungen. Gespeichert werden sie als Claim der Art `context`, nie als Schlüsselzahl. Auf einer Institutsseite sind sie bestätigt, sonst ungeprüft.
- **Weg in den Film:** Der Brief trägt jetzt bis zu 30 Fakten (vorher 10) samt ihrer Art. Die Gliederung legt Hintergrund-Fakten in die Kapitel „Context“ und „Why it happened“ (Mechanismen); die Meldungsfakten tragen das Ereignis. Der Abschnitt „Context“ darf dafür bis zu 150 s lang sein (vorher 90 s). Die LLM-Gliederung (`script.outline` 1.1) kennt das Merkmal `background`.
- **API:** `POST /api/v1/topic-clusters/<id oder c-key>/facts/background` mit `{ projectId?, urls?, suggest?, approvedMaxEur? }`. Antwort 201: `{ created, duplicates, rejected, pages (mit origin), suggested, suggestionFailed, costEur, generationId }`. Fehlercodes wie bei der Faktenerfassung. Bei 422 `no_page_text` war keine Seite lesbar oder für das Thema gibt es keine Seiten.
- **Kosten:** zwei LLM-Aufrufe je Lauf, typisch 1–2 Cent.
- **Prüfung:**
  - `packages/core/tests/background-research-139.test.mjs`;
  - `scripts/check-full-wizard-139.mjs` mit eigener Seite, zwei Instituts-Vorschlägen (davon einer 404), einem verworfenen Blog-Vorschlag und zwei Standardseiten. Ergebnis: 3 Kontext-Fakten, 2 bestätigt, 1 erfundener verworfen. Der Snapshot hat danach 7 Fakten.
