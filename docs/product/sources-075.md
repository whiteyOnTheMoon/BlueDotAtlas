# 075 – Quellenmodell

Stand: 13.12.2026 · DEC-106 · Issue [#99](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/99)

Abnahme: Schlüssel stehen niemals als Klartext in der Quellenliste.

## Felder (`news_sources`, Migration `0005_news_sources_075.sql`)

| Feld | Regel |
| --- | --- |
| `name` | Pflicht, 1–120 Zeichen, einzeilig; unter aktiven (nicht gelöschten) Quellen eindeutig, Groß-/Kleinschreibung egal |
| `kind` | `rss` oder `api` (Enum `bda_source_kind`) |
| `base_url` | `http(s)` mit Host. Keine Zugangsdaten in der URL: kein `user:pass@` und keine Parameter wie `api_key`, `token`, `secret`, `signature`. Das `#…` wird entfernt |
| `api_key_ref` | Optional. **Nur der Name** eines serverseitigen Secrets, Muster `BDA_SOURCE_[A-Z0-9_]`, höchstens 64 Zeichen, z. B. `BDA_SOURCE_NASA_API_KEY` |
| `active` | Standard `false`. Eine aktive API-Quelle braucht eine Schlüssel-Referenz |
| `fetch_interval_minutes` | 15 bis 10080 (eine Woche), Standard 360 |
| `usage_terms` | Pflicht, bis 2000 Zeichen: Nutzungsauflagen der Quelle (Lizenz, Namensnennung, Abrufgrenzen) |
| `last_success_at` | Letzter erfolgreicher Abruf. Wird ab 077/083 vom Abrufdienst gesetzt |
| `created_at`, `updated_at`, `deleted_at` | Wie alle Tabellen. Löschen ist weich, der Name wird danach wieder frei |

Eine Quelle wird einmal angelegt und von allen Videos genutzt. Sie wird nicht pro Video konfiguriert.

## Schlüssel: nur Referenz, nie Wert

Der Wert eines API-Schlüssels steht nie in der Datenbank, nie im Git und nie in einer Antwort an den Browser. Die Quelle speichert nur den **Namen**. Der Wert liegt nach [030](../security/secrets.md) in einer privaten 0600-Datei auf dem Server. Er wird erst ab 082 von einem Server-/Worker-Adapter gelesen.

Drei Schutzschichten:

1. **Validierung** (`packages/core/src/sources.ts`, `parseSourceInput`):
   - Unbekannte Felder wie `apiKey` oder `password` werden abgewiesen.
   - Eine Referenz, die nicht wie ein Name aussieht, wird abgewiesen, etwa `sk-…`, `AIza…`, `ghp_…` oder `DEMO_KEY`.
   - URLs mit Zugangsdaten werden abgewiesen.
2. **Datenbank:** CHECK-Regeln wiederholen das Referenzmuster, die URL-Form, die Intervallgrenzen und die Pflicht zur Referenz bei aktiven API-Quellen. Ein direkter SQL-Insert mit Klartext-Schlüssel scheitert.
3. **Ausgabe** (`sourceDto`): Das DTO wird Feld für Feld gebaut, nichts wird aus der Zeile übernommen. Zum Schlüssel enthält es nur `apiKey: { status: 'none' | 'referenced', ref }`. Eine fehlerhafte gespeicherte Referenz wird nicht ausgegeben.

## Dienst (`packages/db/src/source-service.ts`)

`listSources` (optional nur aktive), `getSource`, `createSource`, `updateSource` (Teiländerung, geprüft gegen den gespeicherten Stand unter Zeilensperre), `setSourceActive`, `deleteSource` (weich) und `recordSourceSuccess` (für den späteren Abruf).

Fehler kommen als `SourceValidationError` mit Feldliste oder als `SourceRefused` (`not_found`, `name_taken`). Fehlermeldungen enthalten keine Eingabewerte.

`nextSourceFetch` (core) berechnet die nächste fällige Abfrage aus Intervall und letztem Erfolg; für inaktive Quellen ergibt es `null`. Der Scheduler folgt in 083.

## Tests

- `packages/core/tests/sources-075.test.mjs`: Referenzmuster mit typischen Schlüsselformaten, URL-Zugangsdaten, Grenzen, DTO-Felder, nächste Abfrage.
- `packages/db/tests/sources-075.integration.test.ts`: Anlegen, Liste, Bearbeiten, Deaktivieren, weiches Löschen. Prüft dazu die Datenbank-CHECKs gegen direkten SQL-Insert und dass ein synthetischer Canary-Wert nie in der Listen-JSON erscheint.

## Grenzen

- Noch keine Oberfläche (076) und kein Abruf (077 ff.). Es werden keine echten Quellen angelegt und keine Anfragen gesendet.
- Der Schutz vor internen Netzzielen (SSRF) folgt mit 081 vor dem ersten Abruf. 075 prüft nur die URL-Form.
- Ein Änderungsprotokoll je Quelle folgt mit 084. Die bestehende `audit_events`-Tabelle ist an Projekte gebunden.
- **VPS:** Die neue Migration muss beim nächsten Web-Update mit `db:migrate` eingespielt werden.
