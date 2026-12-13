# 097 – Asset-Datenmodell mit Rechtefeldern

Stand: 13.12.2026 · DEC-128 · Issue [#121](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/121)

Abnahme: Assets ohne dokumentierten Rechte-Status werden automatisch gesperrt.

Grundlage ist die [Rechte-Matrix 014](../legal/rights-matrix.md) (DEC-030). Kostenlos, öffentlich oder herunterladbar heißt nicht nutzbar. Der Status gilt **je Asset, Dateiversion und Einsatzkontext**.

## MediaAsset (`media_assets`)

Eine Datei von einem Provider. Sie enthält nur die technischen Fakten, keine Rechte.

| Feld | Inhalt |
| --- | --- |
| `provider`, `providerAssetId` | Provider-Kennung (z. B. `nasa_images`, `pixabay`, `wikimedia_commons`, `pexels`, `upload`) und dessen ID; die Kombination ist eindeutig |
| `originUrl`, `creator`, `title` | Originalherkunft, Urheber, Titel |
| `kind` | `image`, `video`, `audio`, `graphic`. Für den Renderer gilt die Zuordnung `still`, `footage`, `music`, `graphic`. |
| `mimeType`, `fileSha256`, `sizeBytes` | Dateityp (muss zur Art passen), SHA-256 der Datei, Größe |
| `durationMs`, `width`, `height` | Länge (nur Video/Audio), Auflösung (nicht bei Audio; Breite und Höhe nur gemeinsam) |

- Provider, ID, Herkunft und Art sind fest. Per PATCH änderbar sind nur Titel, Urheber und die technischen Felder.
- Assets werden **nie gelöscht** (Trigger). Ein unbrauchbares Asset wird gesperrt oder abgelehnt.

## AssetLicense (`asset_licenses`)

Jede Rechteentscheidung ist eine neue, **unveränderliche Revision**: Ein Trigger lehnt UPDATE und DELETE ab. Es gilt die neueste Revision; die älteren bleiben als Verlauf erhalten.

| Feld | Inhalt |
| --- | --- |
| `status` | `unreviewed`, `cleared`, `blocked`, `rejected`. Das ist das Vokabular von Szenen-Schema und Artefakten; die Matrix nennt `cleared` „APPROVED“. |
| `licenseKind` | Rechtsgrundlage, z. B. `public_domain`, `government_work`, `cc0`, `cc_by`, `cc_by_sa`, `cc_by_nc`, `cc_by_nd`, `provider_license`, `own_work`, `written_permission`, `unknown` |
| `licenseName`, `licenseVersion`, `licenseUrl`, `licenseText` | Lizenzbezeichnung, Version, Link und/oder Wortlaut bzw. Nachweis |
| `attributionRequired`, `attribution`, `conditions` | Credit-Pflicht, Credit-Zeile, Auflagen |
| `usageContexts` | abgedeckte Einsatzkontexte: `internal_preview`, `film`, `thumbnail`, `website`, `video_platform`, `monetized` |
| `fileSha256` | die geprüfte Dateiversion; der Server übernimmt sie vom Asset |
| `checkedAt`, `expiresAt` | Prüfdatum, Ablauf |
| `reviewer`, `reason` | prüfende Person (Single-Admin: `admin`), Begründung (immer Pflicht) |

**`cleared` braucht den vollständigen 014-Datensatz.** Fehlt etwas, lehnen der Core (400 mit den Feldnamen) und die Datenbank selbst (CHECK `asset_licenses_cleared_documented`) die Freigabe ab. Pflicht sind:

- eine bekannte Rechtsgrundlage;
- die Lizenzbezeichnung;
- ein Link oder Text als Nachweis;
- das Prüfdatum;
- mindestens ein Einsatzkontext;
- die Dateiversion;
- bei Credit-Pflicht die Credit-Zeile.

## Rechte-Sperre (`rightsGate`, `@bluedotatlas/core/media-assets`)

Für jedes Asset und jeden Einsatzkontext wird berechnet, ob es nutzbar ist. Die Regel ist **fail-closed**: Jeder Grund wird genannt, und schon ein einziger Grund sperrt.

| Grund | Wann |
| --- | --- |
| `no_license` | Es gibt keine Revision, also keinen dokumentierten Rechte-Status. **Jedes neue Asset ist damit in allen Kontexten gesperrt.** |
| `unreviewed`, `blocked`, `rejected` | Die neueste Revision hat diesen Status. |
| `no_file_hash`, `other_file_version` | Das Asset hat keinen SHA-256, oder die Freigabe gilt einer anderen Dateiversion. Eine neue Datei hebt die Freigabe auf. |
| `context_not_covered` | Der Kontext ist nicht freigegeben (z. B. „film“ ja, „thumbnail“ nein). |
| `expired` | Die Lizenz ist abgelaufen. |
| `license_unknown` … `attribution_missing` | Die Dokumentation fehlt (Schutz auch für importierte Altdaten). |

Ein nutzbares Asset liefert zusätzlich seine Credit-Zeile. Die API gibt das Ergebnis für alle sechs Kontexte aus (`rights`). Die Liste lässt sich mit `?usableFor=<kontext>` filtern.

## API (nur Admin)

| Methode | Pfad | |
| --- | --- | --- |
| GET | `/api/v1/media-assets?kind=&provider=&usableFor=` | bis zu 200 Assets, neueste zuerst; Zähler: gesamt, nutzbar je Kontext, ohne Rechte-Status |
| POST | `/api/v1/media-assets` | registrieren: 201; Duplikat 409 `duplicate` |
| GET / PATCH | `/api/v1/media-assets/<id>` | Detail mit neuester Lizenz und Rechte-Sperre; nur technische Felder änderbar |
| GET / POST | `/api/v1/media-assets/<id>/licenses` | Verlauf (neueste zuerst); neue Revision 201; Freigabe ohne SHA-256 → 409 `no_file_hash` |

Mutationen sind nur same-origin erlaubt. Fehlermeldungen nennen die Felder, nicht die eingegebenen Werte. DELETE gibt es nicht (405).

## Prüfung

- Core: `packages/core/tests/media-assets-097.test.mjs` (Eingaben, 014-Pflichtfelder, jeder Sperrgrund).
- DB: `packages/db/tests/media-assets-097.integration.test.ts`. Geprüft werden:
  - neues Asset gesperrt; Duplikat abgewiesen;
  - Freigabe ohne Hash abgewiesen; undokumentierte Freigabe in Core und Datenbank abgewiesen;
  - Freigabe nur für die abgedeckten Kontexte; neue Dateiversion sperrt;
  - Trigger gegen UPDATE und DELETE; Ablauf; Sperre nach früherer Freigabe.
- API: `scripts/check-media-assets-097.mjs` gegen den Produktions-Build (CI-Workflow `ui-review-073-check`).

## Grenzen und nächste Schritte

- **Noch keine Oberfläche:** Galerie und Vorschau kommen in 104.
- Provider-Adapter (098–102) legen Assets und Revisionen über diesen Service an. Eine Provider-Lizenz wird dabei nie automatisch als `cleared` übernommen.
- Eigener Upload kommt in 103, Download und Cache in 105. Bis dahin trägt der Admin den SHA-256 ein.
- Regelwerk-Sperren für NC/ND/SA und Drittmaterial sowie der Prüf-Workflow folgen in 106. 097 speichert nur die Rechtsgrundlage, prüft sie aber noch nicht gegen den Kontext.
- Auf dem VPS erst mit Migration 0015 nutzbar (zusammen mit 0005–0014 freigabepflichtig). Keine Kosten, keine Medien im Repository.
