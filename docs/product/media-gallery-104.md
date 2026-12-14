# 104 – Mediengalerie in Studio-Schritt 4

**Issue:** #128 · **Entscheidung:** DEC-154 · **Status:** zur Abnahme

## Zweck

In Studio-Schritt 4 („Media Library“) werden Medien für ein Projekt ausgewählt: ansehen, filtern, mehrere markieren, für dieses Projekt freigeben oder ablehnen und bei Bedarf wieder entfernen.

## Oberfläche

- **Kacheln** zeigen Vorschau, Titel, Typ, Anbieter, Auflösung (SD/720p/1080p/4K nach der kürzeren Kante), Dauer, Film-Rechtestatus und die Projektentscheidung.
  - Eigene Uploads (103) kommen direkt aus der privaten Bibliothek; Clips zeigen ein Standbild.
  - Anbieter-Assets nutzen die Vorschau-URL, die beim Import gespeichert wurde (nur https, Host vom Adapter geprüft).
- **Detailpanel** („Details“):
  - große Vorschau, bei Clips ein Videoplayer mit Steuerung (eigene Uploads per Range-Anfrage, Anbieter-Clips über deren Vorschau-Rendition);
  - Maße, Dauer, Urheber, Lizenz, Credit, Rechtestatus und Originallink;
  - Freigeben, Ablehnen und Entfernen für dieses eine Asset.
- **Filter:** Suchtext (Titel, Urheber, Anbieter-ID), Anbieter, Typ, Auflösung (≥ 720p/1080p/4K), Rechte (freigegeben, ungeprüft, blockiert, abgelehnt) und Entscheidung (offen, freigegeben, abgelehnt).
- **Mehrfachauswahl:**
  - Checkbox je Kachel und Zähler „N selected“;
  - „Approve selected“, „Reject selected“ (mit optionaler Notiz), „Remove from project“ und „Clear selection“;
  - bis zu 50 Assets je Aktion, alles oder nichts.
- Die **Summenzeile** zeigt Freigaben und Ablehnungen des Projekts und wie viele Freigaben noch auf eine Rechteklärung warten.

## Regeln

- Eine Entscheidung gilt nur für **ein** Projekt (`project_media`, Primärschlüssel Projekt + Asset). Andere Projekte sehen sie nicht.
- Die Freigabe ist **redaktionell**. Sie klärt keine Rechte: Das Rechte-Gate (097) bleibt die einzige Sperre für den Film. Neue Importe und Uploads bleiben `unreviewed`, bis die Rechteprüfung (106) sie freigibt.
- Jede Änderung erzeugt ein Audit-Ereignis `project.media_decision`. Eine Wiederholung derselben Entscheidung ändert nichts und erzeugt kein Ereignis.
- Ab Review (in Review, freigegeben, archiviert) sind die Entscheidungen gesperrt: API 409 `media_locked`, und die Seite zeigt die Sperre.
- Die Datenbank erlaubt nur `approved`/`rejected` und Notizen bis 500 Zeichen. Assets mit Projektbezug können nicht gelöscht werden (ohnehin nie, 097).

## API

| Route | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/media?q&provider&kind&resolution&rights&decision` | Galerie (höchstens 200, neueste zuerst) mit Entscheidung, Summen und Anbieterliste |
| `POST /api/v1/projects/<id>/media` | `{ assetIds: [...], decision: "approved" \| "rejected" \| "remove", note? }`, nur same-origin |
| `GET/HEAD /api/v1/media-assets/<id>/file` | angenommener eigener Upload aus der Bibliothek, mit Range, `Content-Security-Policy: sandbox`, `nosniff`, `no-store` |

Alle Routen sind nur für den Admin. Unbekannte Parameter ergeben 400, andere Methoden 405.

## Tests

- `packages/core/tests/media-gallery-104.test.mjs`: Filter, Eingaben, Auflösungs- und Dauerangaben.
- `packages/db/tests/project-media-104.integration.test.ts`:
  - SQL-Filter (LIKE-Platzhalter werden wörtlich gesucht);
  - Entscheidungen je Projekt, alles oder nichts;
  - Audit, CHECKs, Sperre ab Review;
  - Freigabe ohne Rechteklärung.
- `scripts/check-media-gallery-104.mjs` (CI 073, echter Chrome und echter 103-Worker):
  - Kacheln mit Vorschau, Videoplayer spielt den 1080p-Clip;
  - Filter;
  - Mehrfachfreigabe, Ablehnung mit Notiz und Entfernen;
  - Speicherung und Audit, keine Rechteänderung;
  - Schutzregeln der Routen, Sperre ab Review;
  - axe WCAG 2.1 AA.

## Grenzen

- Höchstens 200 Kacheln je Ansicht; mehr findet man über die Filter.
- Ältere Anbieter-Importe (vor 104) haben keine gespeicherte Vorschau.
- Download und lokaler Cache von Anbieter-Medien folgen mit 105, die Rechteprüfung mit 106.
