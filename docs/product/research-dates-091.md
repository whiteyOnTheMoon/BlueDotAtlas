# 091 – Primärdaten und Veröffentlichungsdaten auseinanderhalten

Stand: 13.12.2026 · DEC-122 · Issue [#115](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/115)

Abnahme: Das System verwechselt ältere Messreihen nicht mit brandneuen Beobachtungen.

## Drei getrennte Daten (Migration `0011_research_dates_091`)

| Datum | Wo | Bedeutung |
| --- | --- | --- |
| Messzeitraum | `claims.observedAt` … `claims.observedUntil` | wann das Gemessene geschah. Ein Ende ist nur mit Anfang erlaubt und liegt nie davor (Dienst-Validierung und DB-CHECK `claims_observation_period`). Ohne Ende ist es ein Zeitpunkt. |
| Publikationsdatum | `claim_evidence.publishedAt` | wann die Quelle es veröffentlicht hat |
| Aktualisierungsdatum | `claim_evidence.updatedAt` (Spalte `source_updated_at`) | letzte Überarbeitung der Quelle |
| Datenstand | `claim_evidence.dataAsOf` | bis wann der Datensatz reicht („data as of“) |

## Einordnung je Aussage (`@bluedotatlas/core/research-dates`, `dates-091-v1`)

Jede Aussage der API trägt `timing`. Es nennt Messzeitraum, erstes Publikations- und letztes Aktualisierungsdatum, den Datenstand, den Abstand Messung→Publikation (`publicationLagDays`) und das Alter der Messung. Gezählt werden nur nicht zurückgezogene Belege. Daraus folgt die Klasse:

| Klasse | Regel | Skriptformulierung |
| --- | --- | --- |
| `new_observation` | Messung endete vor ≤ 14 Tagen **und** wurde ≤ 30 Tage danach veröffentlicht | „observed 9–11 December 2026“ |
| `recent_observation` | Messung endete vor ≤ 365 Tagen | „measured …“, bei später Publikation „…, published …“ |
| `archival_series` | Messung ist älter | „older measurement series (2024–2025), published 10 December 2026 — not a new observation“ |
| `forecast` | Aussageart Prognose | „forecast issued … for …“ |
| `undated` | kein Messzeitraum | „date of observation unknown — do not present as current“ |

Eine neue Veröffentlichung macht also aus alten Daten **nie** eine neue Beobachtung, denn entscheidend ist das Ende des Messzeitraums.

Warnungen:

- `old_data_newly_published`: die Publikation liegt > 30 Tage nach der Messung und ist selbst höchstens 30 Tage alt. Das ist der typische Fall „neue Studie über alte Daten“.
- `missing_observation_date`: ein Messwert hat keinen Messzeitraum.
- `publication_before_observation`: die Publikation liegt vor der Messung (Tippfehler oder Prognose). Bei Prognosen gibt es diese Warnung nicht.
- `updated_after_publication`: die Quelle wurde mehr als einen Tag nach der Erstveröffentlichung überarbeitet. Dann ist zu prüfen, ob sich Zahlen geändert haben.
- `no_publication_date`: kein Beleg nennt ein Publikationsdatum.

Die Skriptformulierung ist englisch, weil der Sprechertext englisch ist.

## Datenstand für Skript und Abspann

`GET /api/v1/claims?topicKey=…` liefert zusätzlich `dataStand`: das späteste `asOf` und eine Zeile je Herausgeber, alphabetisch, z. B. `Example Met Service — data as of 11 December 2026`. Je Herausgeber gilt `dataAsOf`, sonst `updatedAt`, sonst `publishedAt`. Zurückgezogene Belege zählen nicht. 093 (Research Brief) und der spätere Abspann übernehmen diese Zeilen.

## API

- `POST/PATCH /api/v1/claims`: neues Feld `observedUntil` (ISO-Zeitpunkt oder `null`). Ein umgekehrter Zeitraum oder ein Ende ohne Anfang ergibt 400 mit `field: observedUntil`.
- `POST /api/v1/claims/<id>/evidence`: neue Felder `updatedAt` und `dataAsOf`. Ungültige Daten ergeben 400 mit den Feldnamen, ohne die Eingabe zu wiederholen.

## Prüfung

- Core: `packages/core/tests/research-dates-091.test.mjs` (Klassen, Warnungen, Zeiträume, Datenstand).
- DB: `packages/db/tests/research-dates-091.integration.test.ts` (Spalten, CHECK, DTO).
- API: `scripts/check-research-dates-091.mjs` gegen den Produktions-Build, in CI im Workflow `ui-review-073-check`. Lokal: frische Messung → `new_observation` mit Hinweis auf spätere Überarbeitung; Gletscherdaten von 2024–2025, diese Woche veröffentlicht → `archival_series` mit `old_data_newly_published`; Messwert ohne Datum → `undated`.

## Grenzen

- Die Daten trägt der Redakteur ein. Aus Feeds kommt nur das Publikationsdatum (085). Messzeiträume werden nicht automatisch aus Texten gelesen.
- Die Schwellen 14, 30 und 365 Tage sind redaktionelle Setzungen und bei der Abnahme justierbar.
- Auf dem VPS erst mit Migration 0011 nutzbar (freigabepflichtig). Keine Kosten.
