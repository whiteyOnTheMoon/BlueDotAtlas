# 092 – Widersprüche und wissenschaftliche Unsicherheit kennzeichnen

Stand: 13.12.2026 · DEC-123 · Issue [#116](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/116)

Abnahme: Eine unbelegte spektakuläre Aussage wird nicht automatisch als gesichert übernommen.

## Research-Review (`@bluedotatlas/core/research-review`, `review-092-v2`)

Jede Aussage der Claims-API trägt `review`. Es wird beim Lesen berechnet und ändert den gespeicherten Status nie selbst. Es enthält:

- eine von vier Kennzeichnungen;
- die Gründe als Code mit Erläuterung;
- die spektakulären Signalwörter;
- die Zahl unabhängiger stützender Herausgeber;
- die von den Quellen gemeldeten Zahlen samt Spannweite und Abweichungszeilen.

Geprüft wird in dieser Reihenfolge. Die erste zutreffende Stufe gilt:

| Kennzeichnung | `verdict` | Gründe |
| --- | --- | --- |
| **blockiert** | `blocked` | widerlegt (`refuted`); **spektakuläre Formulierung ohne Primärbeleg**; Kennzahl ohne Primärbeleg und ohne Unsicherheitsmarkierung (090); Widerspruch, der nicht als `disputed`/`uncertain` markiert ist |
| **unklar** | `unclear` | ungeprüft (`unverified`); als unsicher markiert; keine stützende Quelle; nur Sekundärquellen |
| **eingeschränkt** | `qualified` | als umstritten markiert (Gegenquellen werden mit „n stützend, m widersprechend (Herausgeber)“ aufgeführt); einschränkende Quelle; **abweichende Zahlen** (Spannweite > 5 %); geringe Konfidenz; spektakuläre Aussage mit nur einem Herausgeber |
| **bestätigt** | `confirmed` | Status `supported`, Primärbeleg und keine der obigen Einschränkungen |

### Spektakuläre Aussagen

Folgende Signalwörter werden als ganze Wörter erkannt (englisch, wie die Quellen):

- record, unprecedented, never before/seen/recorded;
- first time, „… ever“ (largest/hottest/…, ab v2 auch mit bis zu zwei Wörtern dazwischen: „wettest storm ever“), on record/all-time, in history;
- catastrophic, collapse;
- irreversible/tipping point;
- „10-fold“/„times higher“, extinction.

„recorded“ allein zählt nicht.

Für eine solche Aussage gilt:

- Ohne Primärbeleg ist sie **blockiert**, egal wie viele Nachrichtenquellen sie wiederholen.
- Der Status `supported` wird ohne Primärbeleg abgelehnt (409 `claim_rule`, Feld `spectacular_without_primary`). Wird der Primärbeleg zurückgezogen, fällt sie auf `unverified` zurück.
- Mit einem Primärbeleg, aber nur einem Herausgeber ist sie **eingeschränkt**. **Bestätigt** ist sie erst mit mindestens zwei unabhängigen stützenden Herausgebern.

### Abweichende Zahlen

Belege können jetzt `reportedValue` tragen: die Zahl, die diese Quelle selbst nennt, in der Einheit der Aussage (Migration `0012_research_review_092`, Spalte `claim_evidence.reported_value`). Zurückgezogene Belege zählen nicht.

Liegt die Spannweite aller Zahlen (Aussage und Quellen) über 5 % des größten Betrags, entsteht je abweichender Quelle eine Zeile, z. B. `Model Group (secondary) reports 28.1 °C, the claim uses 30.2 °C`. Diese Zeilen sind für den Research Brief (093) und die Skriptnotizen gedacht.

## Topic-Zusammenfassung

`GET /api/v1/claims?topicKey=…` liefert zusätzlich `review` mit:

- `counts`: Anzahl je Kennzeichnung;
- `blocked`: IDs der blockierten Aussagen;
- `withDifferences`: IDs der Aussagen mit abweichenden Zahlen.

## Prüfung

- Core: `packages/core/tests/research-review-092.test.mjs` (Signalwörter, vier Kennzeichnungen, Widersprüche, Zahlenabweichung, Zusammenfassung, Validierung).
- DB: `packages/db/tests/research-review-092.integration.test.ts`.
- API: `scripts/check-research-review-092.mjs` gegen den Produktions-Build (CI-Workflow `ui-review-073-check`).
  - Lokaler Ablauf: „unprecedented, record collapse“ mit zwei Nachrichtenquellen ist blockiert, und `supported` wird mit 409 abgelehnt. Mit Primärquelle und unabhängigen Herausgebern ist die Aussage bestätigt.
  - Bei abweichenden Zahlen und einer widersprechenden Behörde ist die Aussage zuerst blockiert. Als umstritten markiert ist sie eingeschränkt.

## Grenzen

- Die Signalwortliste ist bewusst kurz und erklärbar. Sie ist englisch und bei der Abnahme erweiterbar. Spektakuläre Aussagen ohne diese Wörter erkennt sie nicht.
- „Unabhängig“ zählt hier verschiedene Herausgeber. Die Ursprungsanalyse aus 087 gilt für Meldungen und ist nicht auf Belege übertragen.
- Die 5-%-Schwelle ist eine redaktionelle Setzung.
- Auf dem VPS erst mit Migration 0012 nutzbar (freigabepflichtig). Keine Kosten.
