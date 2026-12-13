# 096 – Research-Validierung mit Testfällen

Stand: 13.12.2026 · DEC-127 · Issue [#120](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/120)

Abnahme: Testfälle führen zu erwarteten Clustern und Warnungen.

## Aufbau (`tests/research/`)

- `fixtures/*.json`: sechs kleine, **synthetische** Nachrichtenlagen. Jede enthält Meldungen, optional Aussagen mit Belegen, einen festen Zeitpunkt `now` und die **erwarteten Ergebnisse**:
  - Cluster: Aufteilung, Orte, Trennregeln;
  - Herkunft: unabhängige Ursprünge, Wiederholungen, Urheber, Beziehungen;
  - Scorecard-Warnungen und Ampel;
  - je Aussage: Review-Urteil und Gründe, Prüfhinweise, Statussperre, zeitliche Einordnung und Zeitwarnungen, Zahlenabweichungen.
- `pipeline.mjs`: dieselbe Kette wie die Datenbankdienste, nur ohne Datenbank:
  - 086 Clustering → 088 Taxonomie → 087 Unabhängigkeit → 089 Scorecard → 094 Ampel;
  - je Aussage 090 Bewertung und Statusprüfung → 091 Zeit → 092 Review.
- `research-validation.test.mjs`: Läuft in `pnpm test` und damit im CI. Geprüft werden:
  - alle Erwartungen exakt, also auch keine zusätzlichen Warnungen;
  - die Vollständigkeit der sechs Fälle;
  - dass die Fixtures keine Geheimnisse und keine privaten Pfade enthalten;
  - dass das Ergebnis nicht von der Reihenfolge der Meldungen abhängt.

## Testfälle

| Fixture | Lage | Erwartung |
| --- | --- | --- |
| `repost` | NASA-Meldung, eine Aggregator-Kopie (gleicher Link mit `utm_*`) und ein Blog „according to NASA“ | 1 Cluster, **1 unabhängiger Ursprung** (`same_link`, `citation`), Warnungen `single_origin` und `reposts`, Ampel **rot**. Die Regenmenge nur aus den Kopien ist **blockiert** (Schlüsselzahl ohne Primärquelle). |
| `correction` | USGS meldet M6.4 und korrigiert auf M6.1; eine Agentur übernimmt 6.4 | 1 Cluster (die Korrektur nennt beide Werte), 2 Ursprünge, Ampel **gelb**. Die alte Zahl ist **blockiert** (Primärbeleg zurückgezogen, USGS widerspricht), die neue ist **bestätigt**. Beide tragen `updated_after_publication`. |
| `multi-place` | Hurrikan „Lior“ über Kuba, Florida und den Bahamas; ein zweiter Sturm „Mira“ bei Kuba; ein Erdbeben auf Kuba | **Lior bleibt ein Cluster** über drei Orte mit 3 Ursprüngen (NHC, NOAA, NASA). Mira wird wegen des anderen Namens getrennt, das Erdbeben wegen des anderen Ereignistyps. |
| `wrong-figure` | Tippfehler M7.2 statt M6.2; Regen 900 mm statt 450 mm laut Primärquelle; „wettest storm ever recorded“ nur sekundär belegt | Die falsche Magnitude wird **getrennt** (Regel Magnitude, als Fast-Treffer sichtbar). Die 900 mm sind **eingeschränkt** mit dem Hinweis „NASA (primary) reports 450 mm“. Die Rekordaussage ist **blockiert** (`spectacular_without_primary`). |
| `old-report` | Gletscherstudie 2001–2020, jetzt veröffentlicht; zwei Waldbrand-Meldungen 19 Tage auseinander; Beleg älter als die Beobachtung | Die Studie ist eine **Archivreihe** mit `old_data_newly_published`. Die Brände werden wegen des Zeitfensters getrennt, beide sind `stale`. Der Beleg erhält `publication_before_observation`. |
| `missing-source` | eine Meldung ohne Link, Datum und Institution; eine Aussage ohne Beleg; eine Schlüsselzahl mit zurückgezogenem Beleg | Ampel **rot** (`undated`, `no_dataset`, `no_map`, `single_origin`, `no_primary`). Die Aussage ohne Beleg ist **unklar**. Die Schlüsselzahl ist **blockiert**, und „supported“ wird gesperrt (`supported_without_evidence`). |

## Gefundene und behobene Schwächen

Die Testfälle haben zwei Fehler aufgedeckt. Beide sind in diesem Schritt behoben, die Versionskennungen sind erhöht:

1. **Clustering `cluster-086-v2`:** Ein benannter Sturm zieht weiter. Die Ortsregel zerlegte Hurrikan Lior bisher in drei Cluster (Kuba, Florida, Bahamas). Teilen zwei Meldungen denselben Sturmnamen, gilt die Ortsregel jetzt nicht. Zeitfenster, Ereignistyp und Magnitude gelten weiter.
2. **Review `review-092-v2`:** „the wettest storm **ever** recorded“ wurde nicht als spektakulär erkannt, weil zwischen Superlativ und „ever“ ein Wort stand. Jetzt sind bis zu zwei Wörter dazwischen erlaubt.

Beide Fälle sind zusätzlich als Unit-Tests in `packages/core/tests` abgesichert. Eine Gegenprobe hat gezeigt, dass der Fixture-Test ohne die Clustering-Korrektur fehlschlägt.

## Bekannte Grenzen (bewusst als Ist-Zustand festgehalten)

- **Kleine Korrekturen bei Magnituden:** 6.4 → 6.1 liegt unter der Zahlenabweichungsgrenze von 5 %, obwohl Magnituden logarithmisch sind. Die Korrektur wird über den widersprechenden Primärbeleg sichtbar, nicht über `figures_differ`.
- **Kopien als Beleg:** Werden zwei Kopien desselben Ursprungs als Belege erfasst, zählt das Review sie als zwei Herausgeber. Belege kennen den Ursprung (087) nicht. Schlüsselzahlen bleiben trotzdem ohne Primärquelle blockiert.
- **Falsche Zahl trotz Primärquelle:** Eine Schlüsselzahl, die der Primärquelle widerspricht (900 statt 450 mm), ist „eingeschränkt“, nicht „blockiert“. Der Unterschied steht in Brief und Review. Eine strengere Regel wäre eine redaktionelle Entscheidung für die Abnahme.
- Die Fixtures sind synthetisch und englisch, wie die Muster. Sie ersetzen keine Prüfung mit echten Feeds; die läuft weiter über 081–085 im CI und auf dem VPS.

## Erweitern

Eine neue Lage ist eine neue JSON-Datei in `tests/research/fixtures/`. Zusätzlich wird sie in `REQUIRED` im Test ergänzt. Die Erwartungen werden **vor** dem Lauf aus redaktioneller Sicht festgelegt. Weicht das Ergebnis ab, wird entweder der Code korrigiert oder die Abweichung hier als Grenze dokumentiert.
