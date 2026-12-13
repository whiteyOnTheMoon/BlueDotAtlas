# 083 – Scheduler, Quoten und Retry-Strategie

Stand: 13.12.2026 · DEC-114 · Issue [#107](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/107)

Abnahme: Zwei parallele Worker erzeugen keine doppelten Importe.

## Datenmodell (Migration `0006_source_ingestion_083`)

### `news_sources`, neue Spalten

| Spalte | Zweck |
| --- | --- |
| `next_fetch_at` | nächste Fälligkeit; leer heißt sofort fällig |
| `last_attempt_at` | letzter Versuch |
| `failure_count`, `last_error_code` | Fehlerzähler und letzter Fehlercode |
| `etag`, `last_modified` | Validatoren für bedingte Abrufe |
| `lease_token`, `lease_expires_at` | Lease je Quelle |

Neue Adresse = frischer Start: Ändert sich die Adresse einer Quelle, werden Validatoren, Back-off und Fälligkeit zurückgesetzt.

### Neue Tabellen

- **`source_fetch_runs`:** das Abrufprotokoll. Eine Zeile je Versuch:
  - Worker, Start, Dauer;
  - Ergebnis `ok` / `not_modified` / `failed` / `skipped`;
  - Fehlercode, HTTP-Status, Feedformat;
  - Einträge gesamt und davon neu.
- **`source_entries`:** importierte Einträge, nur Metadaten (Link, Titel, Kurzfassung, Autor, Datum).
  - **Eindeutig je (Quelle, Dublettenschlüssel)**. Das ist die Dublettensperre in der Datenbank.
  - Das normalisierte Nachrichtenmodell: [085](news-items-085.md).

## Ablauf (`packages/db/src/ingestion-service.ts`, `apps/worker/src/ingest-083.ts`)

1. **Beanspruchen** (`claimDueSource`):
   - Ein Worker nimmt die am längsten fällige aktive Quelle.
   - Die Zeilensperre gilt nur während der Beanspruchung (`FOR UPDATE SKIP LOCKED`). Danach hält er eine Lease (Standard 120 s).
   - Zwei Worker bekommen nie dieselbe Quelle gleichzeitig.
2. **Abrufen:**
   - Eingebaute Quellen auf ihren geprüften Hosts (078–080); eigene RSS-Quellen über den SSRF-sicheren Abruf (081).
   - ETag und Last-Modified werden mitgeschickt.
   - API-Quellen haben noch keinen Import-Adapter und werden als `skipped` (`no_ingest_adapter`) protokolliert.
3. **Abschließen** (`completeSourceFetch`), in einer Transaktion und **nur mit gültiger Lease**:
   - Protokollzeile schreiben;
   - Einträge mit `ON CONFLICT DO NOTHING` einfügen;
   - nächste Fälligkeit setzen;
   - Lease freigeben.
   - Ein Worker, dessen Lease abgelaufen und übernommen ist, schreibt nichts.

## Grenzen und Schonung der Anbieter

- Intervall je Quelle 15 min bis 7 Tage (seit 075). Eine Quelle wird höchstens einmal pro Intervall abgerufen.
- **Fehler:**
  - Das Intervall verdoppelt sich je Fehler in Folge, höchstens ×16 und höchstens 24 h.
  - Bei 429/503 gilt mindestens `Retry-After`.
  - Innerhalb eines Durchlaufs wird nicht wiederholt.
- **Erfolg oder 304:** Der Fehlerzähler wird zurückgesetzt. Bei 304 bleiben die Validatoren erhalten.
- **Je Durchlauf** höchstens 10 Quellen (`maxSources`, maximal 100), ein Abruf zur Zeit je Worker, Takt 60 s.
- Je Abruf weiter die Grenzen aus 077/081: 15 s, 5 MB, 500 Einträge. Gespeicherte Texte sind begrenzt (Titel 500, Kurzfassung 1000, Autor 200 Zeichen).
- Das Protokoll und die Ausgaben des Workers enthalten keine Adressen, keine Schlüssel und keine Feed-Inhalte, nur Fehlercodes. Ein unerwarteter Fehler wird als `internal_error` gespeichert.

## Betrieb

- Start: `pnpm --filter @bluedotatlas/worker start:ingest-083`. Mit `BDA_INGEST_ONCE=1` läuft genau ein Durchlauf.
- Mehrere Instanzen sind erlaubt.
- **Auf dem VPS (DEC-151):** Der Compose-Dienst `ingest` führt die Schleife aus. Er läuft nur mit dem Profil `ingest`, hat Internet (Netz `edge`) für die Feeds und die Datenbank (Netz `private_db`), ist read-only, ohne Capabilities und auf 0,25 CPU und 256 MB begrenzt. Er nutzt die Env-Datei von `web` (`DATABASE_URL`) und startet nach einem Neustart des Servers wieder (`unless-stopped`).
  - Bauen: `docker compose --profile ingest build ingest`.
  - Ein einzelner Durchlauf zur Kontrolle: `docker compose --profile ingest run --rm --no-deps -e BDA_INGEST_ONCE=1 ingest`.
  - Dauerhaft starten: `docker compose --profile ingest up -d --no-deps ingest`. Logs mit `docker compose logs ingest`; sie enthalten nur Quellname, Ergebnis und Zahlen.
  - Stoppen: `docker compose --profile ingest stop ingest`.
  - Der Compose-Sicherheitscheck 029 prüft Profil, Netze, Grenzen und Befehl.

## Prüfung

- `packages/db/tests/ingestion-083.integration.test.ts` (4 Tests, fünfmal hintereinander stabil):
  - Zwei parallele Worker-Schleifen über 6 Quellen: jede Quelle genau einmal, je 25 Einträge, keine Dubletten.
  - **Lease-Übernahme:** Ein hängender und ein übernehmender Worker speichern dieselben 40 Einträge gleichzeitig. Ergebnis: einmal gespeichert, der hängende Worker schreibt nichts. Ein Folgeabruf mit Überschneidung speichert nur die 5 neuen.
  - Back-off (Retry-After 3 h, ×4, ×16, 24-h-Deckel), Reset nach Erfolg, 304 behält Validatoren, neue Adresse setzt zurück.
  - Inaktive und gelöschte Quellen werden nie beansprucht.
- `apps/worker/tests/ingest-083.integration.test.ts` (2 Tests):
  - Zwei parallele `runIngestionTick` über 8 Quellen. Alle erhalten dieselben 30 Einträge; dazu je eine Quelle mit 429 und eine API-Quelle.
  - Ergebnis: jede Quelle einmal, Limit je Durchlauf eingehalten, kein zweiter Abruf vor dem Intervall, `Retry-After` 2 h beachtet.
  - Ein werfender Abruf wird als `internal_error` protokolliert, ohne den Fehlertext.

## Grenzen

- Keine Oberfläche für das Protokoll; sie folgt mit 084 (`/admin/sources`).
- Kein Import von API-Quellen.
- Keine Kosten.
