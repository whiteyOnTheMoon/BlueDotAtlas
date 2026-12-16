# 090 – Claim-/Evidence-Datenmodell

Stand: 13.12.2026 · DEC-121 · Issue [#114](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/114)

Abnahme: Wichtige Messwerte besitzen mindestens einen Primärbeleg oder eine sichtbare Unsicherheitsmarkierung.

## Modell (Migration `0010_claims_evidence_090`)

### `claims`: eine konkrete Aussage

| Feld | Bedeutung |
| --- | --- |
| `topicKey` / `projectId` | Topic-Cluster (086, stabiler Schlüssel) und/oder Videoprojekt; mindestens eines ist Pflicht |
| `statement` | die Aussage (1–1000 Zeichen) |
| `kind` | `measurement`, `event`, `attribution`, `context` oder `forecast` |
| `keyFigure` | wichtiger Messwert. Messwerte sind standardmäßig Kennzahlen; das lässt sich abschalten. |
| `value`, `unit` | Zahl und Einheit; bei Messwerten ist die Zahl Pflicht (CHECK) |
| `observedAt` | wann das Gemessene geschah (091 trennt das vom Veröffentlichungsdatum) |
| `status` | `unverified`, `supported`, `disputed`, `refuted` oder `uncertain` |
| `confidence` | `low`, `medium` oder `high` |
| `uncertaintyNote` | Pflicht bei `uncertain`/`disputed` (CHECK). Das ist die **sichtbare Unsicherheitsmarkierung**. |

### `claim_evidence`: ein Beleg

| Feld | Bedeutung |
| --- | --- |
| `kind` | `primary` (Daten oder Aussage des Urhebers selbst) oder `secondary` (Bericht darüber) |
| `stance` | `supports`, `qualifies` oder `contradicts` |
| `url`, `publisher` | Quelle (nur http/https, ohne Zugangsdaten) |
| `locator` | **genaue Fundstelle**: Abschnitt, Absatz, Tabelle, Datensatzfeld, Seite (Pflicht, ≤ 300) |
| `excerpt` | kurzer Auszug (≤ 500 Zeichen, keine Volltexte) |
| `publishedAt` | Datum des Belegs |
| `newsItemId` | optional der NewsItem aus 085 |
| `withdrawnAt` | Belege werden nie gelöscht, nur zurückgezogen. Zurückgezogene bleiben sichtbar und zählen nicht. |

## Regeln (`@bluedotatlas/core/claims`)

`assessClaim` liefert für jede Aussage eine Markierung, Zählwerte und Probleme:

| Markierung | Bedeutung |
| --- | --- |
| `primary_backed` | mindestens ein stützender Primärbeleg |
| `secondary_only` | nur Sekundärbelege |
| `uncertain` | sichtbar unsicher (`uncertain`/`disputed` mit Begründung) |
| `contradicted` | ein Beleg widerspricht, die Aussage ist aber nicht als umstritten markiert |
| `needs_evidence` | kein Beleg |

**Kernregel:** Eine Kennzahl erfüllt die Belegregel nur mit Primärbeleg oder sichtbarer Unsicherheitsmarkierung.

Statusänderungen, die fehlende Belege verdecken würden, werden mit **409 `claim_rule`** abgelehnt:

- `supported` ohne stützenden Beleg, bei Kennzahlen ohne Primärbeleg;
- `uncertain`/`disputed` ohne Begründung;
- `refuted` ohne widersprechenden Beleg;
- schon beim Anlegen: `supported`/`refuted` ohne Belege.

Wird ein Beleg zurückgezogen und hält der Status danach nicht mehr, fällt er auf `unverified` zurück.

`evidenceReadiness` fasst pro Topic oder Projekt zusammen: Anzahl Kennzahlen, `ready`, fehlende Aussagen. Der Recherchebericht (093) und das Einfrieren (095) prüfen das.

## API (nur Admin; Änderungen same-origin, JSON, 8 KB)

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/v1/claims?topicKey=c-…` oder `?projectId=…` | Aussagen mit Belegen, Markierung und `readiness` (genau ein Filter) |
| POST | `/api/v1/claims` | Aussage anlegen (201) |
| GET/PATCH | `/api/v1/claims/<id>` | lesen; Aussage, Wert, Status, Konfidenz und Begründung ändern |
| POST | `/api/v1/claims/<id>/evidence` | Beleg hinzufügen (201) |
| PATCH | `/api/v1/claims/<id>/evidence/<evidenceId>` | nur `{ "withdrawn": true }` |

Fehler nennen nur Feldnamen oder Regelcodes und wiederholen keine eingegebenen Werte. DELETE ist nirgends erlaubt (405).

## Prüfung

- `packages/core/tests/claims-090.test.mjs`: Validierung, Markierungen, Kernregel, Statusregeln, Readiness.
- `packages/db/tests/claims-090.integration.test.ts` prüft:
  - Kennzahl ohne Beleg, nur Sekundärbeleg und das abgelehnte `supported`;
  - Unsicherheit mit Begründung;
  - Primärbeleg und Zurückziehen mit Rückfall;
  - Widerspruch;
  - DB-CHECKs und unbekannte Referenzen;
  - Projekt-Aussagen.
- `scripts/check-claims-090.mjs` (CI, Produktions-Build) prüft dasselbe über die API, dazu 401/403/400/404/405 und dass keine Werte wiederholt werden.

## Grenzen

- **Erfassung:** Aussagen und Belege werden über die API erfasst oder seit DEC-171 automatisch aus den Meldungsseiten eines Topics ([Faktenerfassung](fact-extraction-139.md)).
- **Belege:** Bei der API trifft der Redakteur die Einstufung „primär/sekundär“; die automatische Erfassung stuft Seiten der Ursprungsinstitution (087) als primär ein.
- **Widersprüche:** Sie werden in 092 genauer gekennzeichnet.
- **VPS:** Auf dem VPS erst mit Migration 0010 (freigabepflichtig).
- **Kosten:** keine.
