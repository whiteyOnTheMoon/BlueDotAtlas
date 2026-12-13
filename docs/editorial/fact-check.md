# Quellen- und Konsistenzprüfung des Skripts (Roadmap 118)

Stand: 13.12.2026 · DEC-138 · Issue [#142](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/142) · Code: `@bluedotatlas/core/fact-check` (`fact-check-118-v1`), Migration `0019_script_fact_reviews_118`, API `GET /api/v1/projects/<id>/script/fact-check`

## Zweck

`ScriptFactCheck` prüft die jeweils neueste Skriptfassung gegen den eingefrorenen Research Brief (095) und die Gliederung (114). Die Prüfung ist regelbasiert. Sie nutzt kein Modell und verursacht keine Kosten. Gefunden wird, was sich aus Text, Belegen und Brief sicher ableiten lässt. Sie ersetzt nicht die Lektüre der Quellen.

## Befunde

Ein **Issue** blockiert, eine **Warnung** verlangt eine Entscheidung.

| Code | Stufe | Bedeutung |
| --- | --- | --- |
| Codes aus 115 (`unsupported_number`, `number_from_other_claim`, `unsupported_month`, `unsourced_fact`, `unknown_claim`, `claim_not_in_outline`, `uncertainty_not_marked`, `exaggeration`) | wie in 115 | Siehe [Sprechertext](narration.md) |
| `unit_mismatch` | Issue | Gleicher Zahlenwert, aber andere Einheit als im belegenden Claim (z. B. 100 mph statt 100 km/h). Die Einheiten werden normalisiert: „kilometres per hour“ ist km/h. |
| `inconsistent_figure` | Issue | Dieselbe Größe eines Claims steht an verschiedenen Stellen mit verschiedenen Werten. |
| `claim_without_source` | Issue | Der zitierte Claim hat im Brief keine Quelle. |
| `no_primary_source` | Warnung | Der Claim stützt sich nur auf Sekundärquellen. |
| `qualified_without_caveat` | Warnung | Ein eingeschränkter Claim (092) wird ohne Einschränkung formuliert. |
| `duplicate_statement` | Warnung | Ein Segment wiederholt ein anderes fast wörtlich (Wortüberdeckung ≥ 80 %). |
| `claim_overused` | Warnung | Ein Claim wird mehr als dreimal zitiert. |

Jeder Befund trägt eine stabile ID aus Code, Segment und Meldung (64-Bit-FNV-1a). Solange sich der Befund nicht ändert, bleibt die ID über neue Fassungen gleich. Eine Entscheidung gilt deshalb so lange, wie der Befund besteht.

## Entscheidungen

`POST /api/v1/projects/<id>/script/fact-check/reviews` mit `{ scriptVersion, findingId, decision, note }`:

| Entscheidung | Wirkung |
| --- | --- |
| `false_positive` | Der Befund ist falsch. Eine Begründung von mindestens 5 Zeichen ist Pflicht. Der Befund ist damit geschlossen. |
| `will_fix` | Der Befund wird im Text behoben. Er bleibt offen, bis eine neue Fassung ihn nicht mehr auslöst. |
| `accepted` | Nur für Warnungen: Die Warnung wird bewusst hingenommen und ist damit geschlossen. Für Issues wird `accepted` abgelehnt. |

Die Regeln gelten im Dienst und zusätzlich als CHECK-Constraint in der Datenbank. Die Tabelle `script_fact_reviews` ist append-only. Jede Entscheidung erzeugt das Audit-Ereignis `project.fact_review`. `scriptVersion` muss die neueste Fassung sein, sonst antwortet die API mit 409. Eine `findingId`, die im aktuellen Bericht nicht vorkommt, ergibt 404.

`ok` ist wahr, wenn kein Issue mehr offen ist.

## Nachweis

- Kern-Tests `packages/core/tests/fact-check-118.test.mjs`. Abnahmekriterium: Eine absichtlich falsche Zahl und ein unbelegter Satz werden gefunden und dem richtigen Segment zugeordnet. Der korrekte Satz bleibt frei.
- Integrationstest `packages/db/tests/fact-reviews-118.integration.test.ts`: Regeln, Audit, append-only.
- E2E `scripts/check-fact-check-118.mjs` gegen den Produktions-Build mit lokalem Gemini-Ersatz (keine Kosten): „150 km/h“ ergibt `unsupported_number`, „About 40,000 homes lost power.“ ohne Beleg ergibt `unsourced_fact`. `false_positive` schließt einen Befund, `will_fix` lässt ihn offen, `accepted` auf ein Issue wird abgewiesen.

## Grenzen

- Die Prüfung erkennt Wortmuster und Zahlen. Inhaltlich falsche Aussagen, deren Zahlen zum Beleg passen, findet sie nicht.
- Synonyme und Umschreibungen gelten nicht als Wiederholung.
- Für den VPS ist Migration 0019 nötig.
