# 089 – Eignung für 8–10 Minuten bewerten (Topic-Scorecard)

Stand: 13.12.2026 · DEC-120 · Issue [#113](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/113)

Abnahme: Jede Empfehlung enthält nachvollziehbare Teilwerte und Warnungen.

## Scorecard (`@bluedotatlas/core/scorecard`, `scorecard-089-v1`)

> „This score supports an editorial decision. It is not a measure of truth, accuracy or importance; every claim still needs evidence (090).“ Dieser Hinweis steht in **jeder** Scorecard.

| Kriterium | Gewicht | Grundlage (je mit Begründungstexten) |
| --- | --- | --- |
| Neuigkeit | 0,15 | Alter der neuesten Meldung: bis 2 Tage 100, danach linear bis 0 nach 30 Tagen. +10 bei laufender Entwicklung (≥ 3 Meldungen über ≥ 1 Tag, letzte ≤ 7 Tage alt). |
| Wissenschaftlicher Erklärwert | 0,25 | Erklärwert des Ereignistyps (z. B. Eisverlust 85, Tropensturm 80), Breite (Kategorien aus 088), wissenschaftliche Begriffe in den Meldungen |
| Verfügbare Daten | 0,20 | offene Datensätze zum Ereignistyp (z. B. NHC Best Track, USGS ComCat, NASA FIRMS), Open-Data-Institutionen in den Meldungen |
| Visualisierbarkeit | 0,15 | Bildwert des Ereignistyps aus dem Orbit, Kartenbezug (088), gemeldete Satellitenbeobachtung |
| Quellenlage | 0,25 | unabhängige Ursprünge aus 087 (1 → 25, 2 → 55, 3 → 75, ≥ 4 → 90), +10 wenn ein Ursprung eine wissenschaftliche Institution ist |
| Ethische Sensibilität | – | gemeldeter Personenschaden (Tote, Vermisste, Vertriebene …), laufende Katastrophe (letzte Meldung < 3 Tage) |

**Gesamtwert:** Σ (Teilwert × Gewicht) − 0,15 × Sensibilität, begrenzt auf 0–100.

- Sensibilität bringt keine Punkte. Sie senkt den Wert und erzeugt immer Warnungen.
- **Empfehlung:** `strong` ab 70, `possible` ab 50, sonst `weak`.
- Der Wert lässt sich aus den Teilwerten nachrechnen; die Tests tun das.

### Warnungen

| Code | Schwere | Auslöser |
| --- | --- | --- |
| `single_origin` | serious | nur ein unabhängiger Ursprung |
| `human_harm` | serious | Personenschaden gemeldet: keine reißerische Darstellung, keine Opferbilder, Zahlen nur aus amtlichen Quellen |
| `ongoing` | caution | laufende Katastrophe: Zahlen ändern sich, auf amtliche Warnungen verweisen, jede Zahl datieren |
| `no_primary` | caution | keine wissenschaftliche Institution unter den Urhebern |
| `no_dataset` | caution | kein offener Datensatz bekannt |
| `undated` | caution | Meldungen ohne Datum |
| `reposts` | info | n Meldungen wiederholen einen anderen Ursprung und zählen nicht als Bestätigung |
| `no_map` | info | kein Kartenbezug |
| `stale` | info | neueste Meldung älter als drei Wochen |

`dataCandidates` nennt die passenden offenen Datensätze. Sie sind nur Kandidaten: Abgerufen wird nichts. 090 und 093 binden sie als Belege ein.

## Einbindung

- `GET /api/v1/topic-clusters` und `/<id>` liefern je Topic `scorecard`.
- `sort=score` sortiert nach Gesamtwert (bestes zuerst, Blättern nach dem Sortieren), `sort=recent` ist der Standard.
- Unbekannte Werte ergeben 400.
- Die Scorecard wird beim Lesen zur vollen Stunde berechnet, weil die Neuigkeit vom Zeitpunkt abhängt. Sie braucht keine Migration.

## Prüfung

- `packages/core/tests/scorecard-089.test.mjs` prüft:
  - Teilwerte mit Begründungen;
  - Nachrechnen des Gesamtwerts und Gewichtssumme 1;
  - Hinweistext;
  - Warnungen bei dünner Quellenlage, Personenschaden und fehlenden Daten;
  - Personenschaden senkt den Wert;
  - Neuigkeitsverfall, `stale`/`undated`, Determinismus.
- `packages/db/tests/scorecard-089.integration.test.ts`: gut belegter Sturm (3 Ursprünge) vor dünner Einzelmeldung, Warnungen, Detail = Liste, Blättern nach Score.
- `scripts/check-scorecard-089.mjs` (CI, Produktions-Build): dasselbe über die API, nachgerechnete Gesamtwerte, 400 bei falschem `sort`.

## Grenzen

- Die Gewichte sind eine redaktionelle Setzung (DEC-120). Sie lassen sich später mit der Betreiberabnahme justieren.
- Erklärwert und Bildwert je Ereignistyp sind Schätzwerte. Die Begründungen machen sie sichtbar.
- Personenschaden wird nur an englischen Schlüsselwörtern erkannt.
- Keine Kosten, kein externer Dienst.
