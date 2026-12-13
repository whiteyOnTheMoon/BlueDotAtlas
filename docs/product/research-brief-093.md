# 093 – Research Brief

Stand: 13.12.2026 · DEC-124 · Issue [#117](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/117)

Abnahme: Der Research Brief ist für Menschen lesbar und maschinell für Script Studio verwendbar.

## Zugang

| Form | Adresse | Für |
| --- | --- | --- |
| JSON `research-brief.v1` | `GET /api/v1/topic-clusters/<id>/brief` | Script Studio (maschinell) |
| Markdown | `GET /api/v1/topic-clusters/<id>/brief?format=markdown` | Weitergabe als Text |
| Ansicht | `/admin/topics/<id>/brief` | Redaktion; mit Links auf JSON und Markdown |

Alle drei sind nur für Admins zugänglich und nur lesend. Der Brief wird bei jedem Aufruf neu aus dem Topic (086–089) und seinen geprüften Aussagen (090–092) gebaut; gespeichert wird er erst mit 095 (Snapshot). Der Text ist englisch wie der Sprechertext.

## Inhalt (`@bluedotatlas/core/research-brief`, `brief-093-v1`)

| Abschnitt | Herkunft |
| --- | --- |
| `situation` | ein Absatz: Ereignis, Zahl der Meldungen und unabhängigen Ursprünge (087), Zeitraum, Kategorie und Ort (088), Zahl der Fakten, offenen Punkte und nicht verwendeten Aussagen |
| `chronology` | datierte Beobachtungen der verwendbaren Aussagen und die Meldungen des Topics (Titeldubletten entfernt), älteste zuerst, höchstens 12 |
| `facts` | **5–10 wichtigste Fakten**: nur Aussagen mit Review *bestätigt* oder *eingeschränkt* (092). Bestätigte stehen vor eingeschränkten, Kennzahlen zuerst, dann nach Zahl der Primärbelege. Jeder Fakt trägt Zahl und Einheit, die Datierung für das Skript (091), stützende Quellen mit Fundstelle und bei Einschränkung die Vorbehalte. |
| `uncertainties` | unklare Aussagen mit Grund, abweichende Zahlen, Widersprüche, „alte Daten neu veröffentlicht“ und die Warnungen der Scorecard (089) |
| `notUsed` | **blockierte Aussagen** mit Grund. Sie erscheinen nie als Fakt, und ihre Quellen werden nicht zitiert. |
| `sources` | Belege der nicht blockierten Aussagen (primär vor sekundär), dann die Meldungen des Topics (`report`) |
| `visualIdeas` | Karte (Kartenpunkt aus 088), Diagramm je Kennzahl, Zeitleiste, Datensatz-Kandidaten (089) und typisches Bildmaterial je Ereignistyp (Rechte prüfen) |
| `dramaturgy` | Vorschlag in fünf Takten: Einstieg (stärkste bestätigte Kennzahl), Kontext, Belege, Unsicherheit, Ausblick (nur mit belegter Prognose) |
| `dataStand` | Datenstand-Zeilen (091), nur für tatsächlich verwendete Quellen |
| `readiness` | bereit nur mit ≥ 5 Fakten, ohne blockierte Kennzahl und mit mindestens einer Primärquelle; sonst Liste der Gründe |

`validateResearchBrief` prüft die Struktur für Verbraucher wie Script Studio:

- Schema-Kennung und Pflichtfelder;
- höchstens 10 Fakten;
- jeder Fakt *bestätigt* oder *eingeschränkt*, mit mindestens einer Quelle.

## Prüfung

- Core: `packages/core/tests/research-brief-093.test.mjs`. Geprüft werden Reihenfolge der Fakten, Vorbehalte, blockierte Aussage nicht als Fakt, Chronologie, Quellen, Bildideen, Dramaturgie, Bereitschaft, Markdown und Validator.
- API und Ansicht: `scripts/check-research-brief-093.mjs` gegen den Produktions-Build (CI-Workflow `ui-review-073-check`). Ablauf:
  - Aus drei synthetischen Meldungen entsteht ein Sturm-Topic.
  - Über die API kommen acht Aussagen hinzu: sechs belegt (davon eine mit abweichender Zahl), eine spektakuläre nur aus der Boulevardpresse und eine ungeprüfte.
  - Ergebnis: 6 Fakten, die spektakuläre Aussage unter „Not used (blocked)“, Markdown mit allen Abschnitten. Die Ansicht zeigt dieselben Abschnitte, axe WCAG 2.1 AA ohne ernste Verstöße.
  - Schutzprüfungen: 401, 400, 404 und 405.

## Grenzen

- Der Brief ist eine Zusammenstellung, kein Text eines Sprachmodells. Formulierung und Auswahl bleiben redaktionell.
- Die Erfassung der Aussagen läuft vorerst über die API. Die Oberfläche dafür folgt mit 094 (Discover, Studio-Schritt 3).
- Ohne Migrationen 0010–0012 auf dem VPS ist der Brief dort nicht nutzbar (freigabepflichtig). Keine Kosten.
