# 087 – Übernommene Pressemitteilungen als gemeinsame Ursprünge erkennen

Stand: 13.12.2026 · DEC-118 · Issue [#111](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/111)

Abnahme: Zwei Reposts einer einzigen NASA-Mitteilung erhöhen die Bestätigungszahl nicht künstlich.

## Source-Independence-Report (`@bluedotatlas/core/independence`, `independence-087-v1`)

Der Report läuft für die Meldungen eines Ereignisses, also für die Mitglieder eines Topic-Clusters aus 086. Er fasst Meldungen zu **Ursprüngen** zusammen. Die Bestätigungszahl ist die Zahl der Ursprünge, nicht die Zahl der Meldungen oder Quellen.

### Regeln: zwei Meldungen haben denselben Ursprung bei …

| Regel | Beziehung | Beispiel-Begründung |
| --- | --- | --- |
| gleichem kanonischem Link (ohne `utm_*`/`fbclid`, `www.`, Schema, Schrägstrich am Ende) | `same_link` | „same canonical link: example.org/story“ |
| gleichem Herausgeber (Institution hinter Quelle, Credit oder Link-Domain, sonst gleiche Quelle) | `same_publisher` | „same publisher: NOAA“ |
| Zuschreibung an die Institution, die die frühere Meldung selbst veröffentlicht hat („according to NASA“, „NASA said“, „Credit: NASA“, „press release“) | `citation` | „attributes its content to NASA, the publisher of the original; shares 81 % of text fragments“ |
| beide Meldungen schreiben derselben abwesenden Institution zu und teilen ≥ 25 % Textfragmente | `repost` | „both attribute to USGS; shares 64 % of text fragments“ |
| ≥ 50 % gemeinsame Textfragmente (4-Wort-Schindeln, bezogen auf den kürzeren Text) | `repost` | „shares 72 % of text fragments“ |

Mehrere Meldungen desselben Herausgebers (z. B. zwei NOAA-Updates) zählen ebenfalls nur einmal.

### Ausgabe

- Je Ursprung:
  - das **kanonische Element**: vom Urheber selbst veröffentlicht, sonst das früheste;
  - der **Urheber** (Institution), falls bekannt;
  - je Mitglied die Beziehung, die Meldung, an die es gebunden wurde, und die Begründungen.
- Summen: `reports`, `independentOrigins` (Bestätigungen), `dependentReports`.
- Das Ergebnis ist deterministisch und unabhängig von der Reihenfolge. Kein externer Dienst, keine Kosten.

## Einbindung

- `GET /api/v1/topic-clusters` und `/<id>` liefern je Cluster:
  - `independentOrigins` neben `itemCount` und `sourceCount`;
  - den vollständigen Report unter `independence`.
- Der Report wird beim Lesen aus Titel, Kurzfassung, Link, Quelle und Credit berechnet. Er braucht keine eigene Tabelle und bleibt nach jedem Cluster-Neuaufbau aktuell.
- Kurzfassungen dienen nur der Berechnung und werden in der Mitgliederliste nicht wiederholt.
- Die Eignungsbewertung (089) und der Recherchebericht (093) zählen Bestätigungen über `independentOrigins`.

## Prüfung

- `packages/core/tests/independence-087.test.mjs` prüft:
  - NASA-Mitteilung, zwei Reposts, zwei NOAA-Meldungen und ein lokaler Bericht ergeben 6 Meldungen, aber nur 3 Ursprünge;
  - die abwesende USGS als Urheber;
  - kopierten Text;
  - gleichen Link;
  - echte Unabhängigkeit;
  - Hilfsfunktionen und Reihenfolge.
- `packages/db/tests/independence-087.integration.test.ts`: Cluster mit 4 Quellen, aber 2 unabhängigen Ursprüngen.
- `scripts/check-independence-087.mjs` (CI, Produktions-Build): dasselbe über die API, mit Begründungen.

## Grenzen

- **Grundlage:** nur Titel, Kurzfassung, Link und Credit. Volltexte und Zitierketten in Artikelseiten werden nicht gelesen (Metadaten-Grundsatz aus 085).
- **Zuschreibungen:** englische Muster und die Institutionen aus 086. Unbekannte Agenturen (z. B. Nachrichtenagenturen) erkennt nur die Textfragment-Regel.
- **Konservativ:** Ähnlicher, aber eigenständig formulierter Bericht bleibt unabhängig. Kopierte Kurzfassungen werden dagegen immer zusammengefasst.
