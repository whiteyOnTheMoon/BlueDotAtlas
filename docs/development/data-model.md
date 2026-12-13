# BlueDotAtlas – Datenmodell und Statusregeln (Roadmap 024)

**Status:** Implementierung auf `feat/024-project-video-model`, abnahmebedürftig. [Issue #41](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/41).

## Ziel und Vertragsgrenzen

PostgreSQL ist die persistente Quelle der Wahrheit. Das Modell führt in **`drizzle/0001_*.sql`** acht fachliche Tabellen ein und erweitert die technische `app_metadata`-Baseline aus 023. Die SQL-Migrationen und die Drizzle-Snapshots werden **gemeinsam** versioniert. Dieses Schema allein schaltet **keine** Admin-Anmeldung, API, Worker-Ausführung oder Veröffentlichung frei.

| Tabelle | Fachlicher Zweck / Beziehungen | Wichtige Integrität |
| --- | --- | --- |
| `video_projects` (`VideoProject`) | Titel, aktueller Versionszähler und Projektstatus | UUID, nichtleerer Titel, Status-Enum, Soft-Delete |
| `project_versions` (`ProjectVersion`) | Versionierter JSON-Snapshot eines Projekts | Einzigartig (Projekt-ID, positive Revision), FK ohne Cascade-Löschung |
| `step_progress` (`StepProgress`) | Daten und Status je Wizard-Schritt einer **konkreten Projektversion** | Schritt 1–7, genau ein Datensatz je Version/Schritt |
| `videos` (`Video`) | Video und Status, optional Slug/Dauer/finales Artefakt | Passende Projekt-Version per zusammengesetztem FK; Published braucht finale Datei + Zeitpunkt; **nicht automatisch öffentlich** |
| `render_jobs` (`RenderJob`) | persistierbarer Jobstatus und Version/Video-Referenz | Fortschritt 0–100 %, Retry-Zähler und DB-Status-Enum; echte Queue folgt 027 |
| `approvals` (`Approval`) | manuelle, revisionsgebundene Entscheidungen für Skript, Rechte, Render, Publish | Pending ohne Entscheidungszeit; Approved/Rejected mit Zeit; **keine** automatische Genehmigung |
| `artifacts` (`Artifact`) | Referenz auf lokales Medienobjekt oder ursprüngliche Quelle | Nur Pfad-/Quellreferenz, keine Mediendaten in DB; Rechte default **unreviewed** |
| `audit_events` (`AuditEvent`) | Ereignisprotokoll pro Projekt | Append-only-Anwendungsregel, keine Soft-Delete-Spalte; UUID, UTC-Zeit und JSON-Details |

Die betriebliche Konvention `created_at`/`updated_at`/`deleted_at` gilt für fachliche Arbeitsdatensätze; Audit-Events bilden die **bewusste Ausnahme**: Einträge werden nicht gelöscht oder rückwirkend überschrieben. Alle Zeitangaben sind PostgreSQL `timestamptz`; physische Dateien liegen später im getrennten lokalen Storage (028), **nicht** in PostgreSQL.

## Status und Übergänge

Die **kanonischen** Begriffe und zulässigen Übergänge liegen in `packages/core/src/status.ts`; Datenbank-Enumeinträge werden daraus abgeleitet.

- **Projekt:** `draft → in_progress → in_review → approved`; Revisionen dürfen bewusst zurück in Arbeit, und vor dem Archivieren ist ein ausdrücklicher Übergang erforderlich. `archived` ist endgültig. Sprünge wie `draft → approved` oder `archived → draft` werden abgelehnt.
- **Renderjob:** `queued → running → succeeded/failed/cancelled`; ein gescheiterter Job kann erst nach ausdrücklich kontrolliertem Retry wieder `queued` werden. **Render success bedeutet keine redaktionelle Freigabe**.
- **Video:** `draft → rendered → in_review → ready`. Der generische Statusautomat erlaubt **keinen** Übergang nach `published`. Die spätere manuelle Veröffentlichungsoperation muss Rechtekette, freigegebene Projektversion und finales Artefakt zusätzlich prüfen; sie wird hier **nicht** implementiert.
- **Assetrechte:** `unreviewed` als sicherer Default. `blocked`/`rejected` sind niemals implizit freigegeben.
- **Wizard:** sieben Originalschritte aus PRD-010, pro Projektversion je ein Datensatz; neue Versionen kopieren den alten Zustand **nicht** automatisch (die Versionierungs- und Autosave-Logik gehört zu 032).

`createProject()` erzeugt Titel, Revision 1, alle sieben Schrittzeilen (nur Schritt 1 aktiv) und ein Audit-Event **in einer Transaktion**. `transitionProjectStatus()` liest die Projektzeile mit PostgreSQL-`FOR UPDATE`-Sperre, prüft das Core-Statusmodell und schreibt den neuen Zustand **mit Audit in derselben Transaktion**; bei unzulässigem Sprung bleibt die DB unverändert. `getProject()` filtert Soft-Deletes. Diese serverseitigen Helpers ersetzen **keine** Authentifizierung oder Berechtigungsprüfung einer späteren API (025–026).

## Lokaler/CI-Test

- Eigene wegwerfbare PostgreSQL-16-DB: **nur** `localhost/bda_test` und `BDA_DB_TEST=1` sind für automatisierte Integrationstests zugelassen.
- `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build`.
- `pnpm --filter @bluedotatlas/db test:integration`: Basismigration + Folgemigration auf frischer DB, erneute Migration, Persistenz über neue Pool-Verbindung, positive/negative Statusübergänge, Constraints, Soft-Delete, Audit sowie Seed-Verhalten.
- `pnpm --filter @bluedotatlas/db db:check` und `pnpm --filter @bluedotatlas/db db:generate` **dürfen keine** zusätzliche Driftmigration erzeugen. SQL und JSON-Snapshots müssen exakt in Git stehen.

## Sicherheits- und Deployment-Gates

Der Schutz der externen HTTP-API, des Einzeladmins und des öffentlichen Videoplayer-Queries folgt in 025–026 und späteren Roadmap-Aufgaben; **keine** Render-/Publikationsfunktion ist hier live. Ein Datenbankschema ist kein Freibrief, `published` aus Renderergebnissen zu setzen. Das tatsächlich sichere Publish-Kommando mit revisionsgebundenen Freigabe-/Medienrechten ist Teil der späteren Publish-Gates. Keine Änderungen an bestehenden VPS-Datenbanken, Docker-Volumes, API-Secrets oder Fremdprojekten. Die echte Backup-/Restore-Abnahme ist Roadmap 034.

**Migrationshinweis 024:** Die zusammengesetzte Video-FK benötigt den eindeutigen Index auf `(project_id, id)` in `project_versions`. Drizzle Kit 0.31.11 ordnet beim Erstgenerieren die `ALTER TABLE ... FOREIGN KEY`-Zeilen vor die `CREATE UNIQUE INDEX`-Zeilen ein. Deshalb wurde **nur die Reihenfolge dieses Index in `0001`** angepasst, um einen frischen PostgreSQL-16-Aufbau zu ermöglichen. Der korrespondierende Snapshot bleibt kanonisch; dies ist ein validierter manueller SQL-Sicherheitsfix.


## 067 – Publikationsfelder

Migration `0004_video_publication_067.sql` ergänzt `videos` um `description`, `language` (BCP 47, Standard `en`) und `thumbnail_artifact_id` und erzwingt die Veröffentlichungsregeln per CHECK: Slug-Format, Slug bei `published`, `published_at` nur bei `published`, Sprachformat, Beschreibungslänge. Details: [067](../product/video-publication-067.md).

## 075 – Nachrichtenquellen

Migration `0005_news_sources_075.sql` legt `news_sources` und das Enum `bda_source_kind` (`rss`, `api`) an. CHECK-Regeln erzwingen Namen, `http(s)`-URL ohne Zugangsdaten, Schlüssel nur als Referenzname `BDA_SOURCE_…`, Referenzpflicht für aktive API-Quellen, Intervall 15–10080 min und Nutzungsauflagen. Der Name ist unter nicht gelöschten Quellen eindeutig (Groß-/Kleinschreibung egal). Details: [075](../product/sources-075.md).

## Abruf und Import (083)

- `news_sources` erhält Planungs- und Lease-Spalten:
  - `next_fetch_at`, `last_attempt_at`;
  - `failure_count`, `last_error_code`;
  - `etag`, `last_modified`;
  - `lease_token`, `lease_expires_at`.
- `source_fetch_runs` protokolliert jeden Abrufversuch: Ergebnis, Fehlercode, HTTP-Status, Dauer, Einträge gesamt/neu und Worker.
- `source_entries` speichert importierte Metadaten. Der Unique-Index `(source_id, dedupe_key)` ist die Dublettensperre.
- Details: [083](../product/ingestion-083.md).

### NewsItem (085, Migration `0007_news_items_085`)

- Eine Zeile in `source_entries` ist ein normalisierter NewsItem. 085 ergänzt `guid` (Kennung des Herausgebers), `language` (BCP-47, Kleinbuchstaben), `updated_at`, `credit`, `content_access` (nur `metadata_only` erlaubt), `last_run_id` und `last_seen_at`.
- Herkunft: `first_run_id`/`first_seen_at` bleiben beim ersten Import stehen, `last_run_id`/`last_seen_at` wandern mit jedem Abruf, der den Eintrag erneut sieht.
- Details: [085](../product/news-items-085.md).

### Topic-Cluster (086, Migration `0008_topic_clusters_086`)

- `topic_clusters` hält ein Ereignis-Cluster: Schlüssel, Label, Typ, benanntes Ereignis, Orte, Institutionen, Begriffe, Fast-Treffer, Zeitraum und Algorithmus-Version.
- `topic_cluster_members` verknüpft genau einen NewsItem mit einem Cluster, mit Wert, Verknüpfung und Begründungen.
- Beide Tabellen sind abgeleitete Daten, die der Worker neu aufbaut. Details: [086](../product/topic-clustering-086.md).
- 088 (Migration `0009_topic_taxonomy_088`) ergänzt `topic_clusters` um Kategorien, Primärkategorie mit Begründungen, Ortskette (GIN-Indizes), Kartenpunkt und Ausdehnung. Details: [088](../product/topic-taxonomy-088.md).

### Claims und Belege (090, Migration `0010_claims_evidence_090`)

- `claims` speichert eine Aussage zu einem Topic (`topic_key`) oder Projekt: Art, Kennzahl, Wert/Einheit, Beobachtungszeit, Status, Konfidenz und Unsicherheitsbegründung.
  - Die Begründung ist bei `uncertain`/`disputed` Pflicht (CHECK).
  - Messwerte brauchen eine Zahl.
- `claim_evidence` speichert die Belege: primär/sekundär, Haltung, Quelle, Herausgeber, genaue Fundstelle, Auszug, Datum und optional den NewsItem.
  - Belege werden nie gelöscht, nur mit `withdrawn_at` zurückgezogen.
- Details: [090](../product/claims-evidence-090.md).

### Research-Daten (091, Migration `0011_research_dates_091`)

- `claims.observed_until` ergänzt `observed_at` zu einem Messzeitraum. Der CHECK `claims_observation_period` verlangt einen Anfang, und das Ende darf nicht davor liegen.
- `claim_evidence.source_updated_at` (API `updatedAt`) und `claim_evidence.data_as_of` (API `dataAsOf`) stehen neben `published_at`.
- Einordnung und Datenstand werden beim Lesen berechnet (`@bluedotatlas/core/research-dates`), nicht gespeichert. Details: [091](../product/research-dates-091.md).

### Research-Review (092, Migration `0012_research_review_092`)

- `claim_evidence.reported_value` (API `reportedValue`) speichert die Zahl, die die Quelle selbst nennt, in der Einheit der Aussage.
- Die Kennzeichnung bestätigt/eingeschränkt/unklar/blockiert wird beim Lesen berechnet (`@bluedotatlas/core/research-review`), nicht gespeichert. Details: [092](../product/research-review-092.md).

### Topic des Projekts (094, Migration `0013_project_topic_094`)

- `video_projects.topic_key`, `topic_label` und `topic_selected_at`: das in Studio-Schritt 3 gewählte Topic (stabiler Cluster-Schlüssel, Label zum Auswahlzeitpunkt).
- Der CHECK `video_projects_topic` verlangt, dass alle drei Felder leer oder alle gesetzt sind.
- Änderungen erzeugen die Audit-Ereignisse `project.topic_selected` bzw. `project.topic_cleared`. Details: [094](../product/discover-topics-094.md).

### Topic-Snapshots (095, Migration `0014_topic_snapshots_095`)

- `topic_snapshots`: Projekt, Version (eindeutig je Projekt), Topic-Schlüssel, Grund (`selected` oder `accepted_updates`), Inhalt (`topic-snapshot.v1`) und SHA-256-Hash.
- Der Trigger `topic_snapshots_append_only` lehnt UPDATE und DELETE ab. Das Audit-Ereignis heißt `project.topic_snapshot`. Details: [095](../product/topic-snapshot-095.md).

### Medien und Rechte (097, Migration `0015_media_assets_097`)

- `media_assets`: Provider und Provider-ID (eindeutig), Herkunfts-URL, Urheber, Art (`bda_media_kind`), MIME-Typ, SHA-256, Größe, Länge, Auflösung. Ein Trigger verhindert das Löschen.
- `asset_licenses`: Revision je Asset, Status (`bda_artifact_rights`), Rechtsgrundlage, Lizenzangaben, Credit, Auflagen, Einsatzkontexte (JSON-Array), Dateiversion, Prüf- und Ablaufdatum, Prüfer, Begründung. Append-only per Trigger; CHECK `asset_licenses_cleared_documented`. Details: [097](../product/media-assets-097.md).
