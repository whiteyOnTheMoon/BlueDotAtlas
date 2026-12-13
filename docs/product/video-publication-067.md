# 067 – Videometadaten und Sichtbarkeit

**Roadmap:** 067 · **Issue:** #91 · **Entscheidung:** DEC-088

## Datenmodell (Migration `0004_video_publication_067.sql`)

| Feld | Bedeutung | Regel in der Datenbank |
| --- | --- | --- |
| `title` | Titel (bestehend) | nicht leer |
| `description` | Beschreibung, optional | höchstens 2000 Zeichen |
| `language` | Sprache (BCP 47, z. B. `en`, `de`, `pt-BR`) | Standard `en`, Format geprüft |
| `thumbnail_artifact_id` | eigenes Poster des Videos | Fremdschlüssel auf `artifacts` |
| `duration_ms` | Dauer (bestehend) | ≥ 0 |
| `slug` | öffentliche Adresse | Kleinbuchstaben, Ziffern, Bindestriche, ≤ 120 Zeichen, eindeutig |
| `status` | `draft`, `rendered`, `in_review`, `ready`, `published` | `published` verlangt Slug, Hauptdatei und Datum |
| `published_at` | Veröffentlichungszeitpunkt | nur bei `published` gesetzt |

Die Datenbank erzwingt diese Regeln auch dann, wenn jemand die Dienstfunktionen umgeht. Der Integrationstest prüft das direkt per `UPDATE`.

## Dienst (`packages/db/src/publication-service.ts`)

Jede Funktion sperrt die Videozeile und schreibt einen Audit-Eintrag in derselben Transaktion:

- **`updateVideoMetadata`:** Titel, Beschreibung, Sprache, Slug und Poster. Slug und Poster sind gesperrt, solange das Video veröffentlicht ist. Das Poster muss ein `thumbnail`-Bild derselben Projektversion mit Rechte-Status `cleared` sein.
- **`markVideoReady`:** `draft`, `rendered` oder `in_review` → `ready`. Braucht eine Hauptdatei.
- **`publishVideo`:** `ready` → `published`. Geht nur, wenn gerade alle Regeln erfüllt sind: Slug, Hauptdatei vorhanden und `cleared`, Poster gültig, Projekt nicht gelöscht. Das Datum kommt aus der Datenbankuhr.
- **`withdrawVideo`:** `published` → `ready`. Das Datum wird gelöscht; das Video ist sofort aus Raster und URL verschwunden.

Abgelehnte Aufrufe werfen `PublicationRefused` mit einem festen Grund, z. B. `not_ready` oder `final_artifact_not_cleared`.

**Bewusst nicht freigeschaltet:** Keine Web-Route und kein Admin-Knopf ruft diese Funktionen auf. Laut Roadmap ist Veröffentlichen erst nach manueller Freigabe in M12 möglich; der Routen-Test stellt das sicher.

## Öffentliche Ausgabe

- **Startseite und Detailseite** zeigen nur `published` mit Datum ≤ jetzt, rechtegeprüfter, nicht gelöschter Hauptdatei und nicht gelöschtem Projekt (065/066).
- **Detailseite:** Beschreibung als Text und `<meta name="description">`; Untertitelspur in der Videosprache (z. B. `de` → „German“).
- **Poster:** Das eigene Poster (`thumbnail_artifact_id`) hat Vorrang; sonst das neueste freigegebene Thumbnail der Version (066), sonst das Marken-Ersatzbild.

## Abnahme (Roadmap)

„Ein unveröffentlichtes Video erscheint weder im Grid noch per öffentlicher URL.“ Nachweise:
- `publication.integration.test.ts`: in `ready` und nach dem Zurückziehen weder in `listPublishedVideos` noch über `getPublishedVideo`;
- `check-video-066.mjs` gegen den Produktions-Build:
  - Entwurf → Metadaten → `ready`: Raster ohne Film, Seite und Datei 404;
  - nach `publishVideo` öffentlich, nach `withdrawVideo` sofort wieder 404 und aus dem Raster verschwunden.
