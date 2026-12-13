# 098 – Gemeinsame Provider-Schnittstelle für Medien

Stand: 13.12.2026 · DEC-129 · Issue [#122](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/122)

Abnahme: Ein Provider kann deaktiviert werden, ohne Galerie oder Renderer anzupassen.

## Aufbau (`packages/providers/src/media`, Export `@bluedotatlas/providers/media`)

| Datei | Inhalt |
| --- | --- |
| `types.ts` | `MediaProviderAdapter`: Search, Details, LicenseInfo, Preview, Download und Quota. Normalisierte Typen: `MediaCandidate`, `MediaDetails` (mit Renditions), `ProviderLicenseInfo`, `QuotaInfo`, `DownloadResult`. |
| `errors.ts` | `MediaProviderError` mit festen Codes. Jede Meldung ist fest je Code; es gibt keine Schlüssel, Suchtexte oder Antwortinhalte darin. `transient` markiert vorübergehende Fehler. |
| `http.ts` | Gemeinsames HTTP (Details unten) und `downloadToSink` (streamt in einen Sink und berechnet SHA-256). |
| `registry.ts` | `MediaRegistry`: Status je Provider, Ein-/Ausschalten per Konfiguration, `searchAll` über alle aktiven Provider. |
| `proposal.ts` | `assetInputFrom` (Eingabe für das 097-Asset) und `licenseProposalFrom`. Letzteres liefert immer `unreviewed`. |

Das gemeinsame HTTP in `http.ts` arbeitet so:

- nur https;
- eine **feste Host-Liste je Provider**, die auch für Redirects gilt;
- keine Cookies;
- Zeitlimit (15 s), Größenlimits (JSON 2 MB, Download 500 MB; 105 kann kleinere Limits setzen);
- HTTP-Status werden in typisierte Fehler übersetzt (401/403 → `unauthorized`, 404 → `not_found`, 429/503 → `rate_limited` mit `Retry-After` usw.).

Fehlercodes: `disabled`, `not_configured`, `unsupported`, `invalid_query`, `not_found`, `unauthorized`, `rate_limited`, `quota_exhausted`, `host_refused`, `timeout`, `unreachable`, `http_error`, `unexpected_response`, `too_large`.

## Ein- und Ausschalten

- `BDA_MEDIA_PROVIDERS_DISABLED=pexels,pixabay` schaltet Provider ab. Das ist reine Konfiguration, ohne Codeänderung.
- Ein Provider mit Schlüsselpflicht (`keyVariable`, immer `BDA_MEDIA_<NAME>_KEY`) ohne gesetzten Schlüssel gilt als `not_configured`.
- `list()` zeigt je Provider: Status, Medienarten, Operationen, `optional`, Nutzungsbedingungen mit Prüfdatum. Schlüssel zeigt es nie.
- `searchAll()` fragt alle aktiven Provider parallel ab und mischt die Treffer abwechselnd, damit kein Provider die erste Seite dominiert. Abgeschaltete, unkonfigurierte oder fehlerhafte Provider erscheinen nur als Status in `providers` und blockieren die anderen nie. Auch ein Programmfehler im Adapter wird zu `unexpected_response`, ohne Inhalte durchzureichen.
- Die Registry filtert Treffer selbst nach Provider und angefragter Medienart, statt dem Adapter zu vertrauen. Suchanfragen werden vorab geprüft:
  - Text 2–200 Zeichen;
  - Seite 1–50 mit 1–50 Treffern;
  - nur bekannte Medienarten.

**Warum Galerie und Renderer unberührt bleiben:**

- Die Galerie (104) ruft nur `searchAll` und `list` auf. Sie zeigt, was zurückkommt, und den Status der übrigen Provider.
- Der Renderer kennt keine Provider. Er arbeitet nur mit gespeicherten `media_assets`, ihrer Rechte-Sperre (097) und dem lokalen Cache (105).
- Ein abgeschalteter Provider liefert also keine neuen Treffer. Bereits übernommene Assets bleiben mit ihrem Rechte-Status nutzbar.

## Rechte

`licenseProposalFrom` übernimmt die Lizenzangaben des Providers als **Hinweis** für die Prüfung (106): Rechtsgrundlage, Name, Version, Link, Credit und Hinweise wie „third-party material“. Der Datensatz ist immer `unreviewed`, ohne Einsatzkontext und ohne Prüfdatum. Eine Provider-Lizenz wird also nie automatisch eine Freigabe (014, DEC-128).

## Prüfung

`packages/providers/tests/media-098.test.mjs` arbeitet nur mit synthetischen Adaptern und einem eingeschleusten `fetch`; es gibt keinen Netzzugriff. Geprüft werden:

- Status aus der Konfiguration; Schlüssel erscheinen nie in Listen oder Fehlern.
- Dieselbe „Galerie“-Funktion mit allen Providern, mit abgeschalteten und mit keinem.
- Ein fehlerhafter Provider und ein Adapter-Fehler beeinträchtigen die anderen nicht.
- Die Registry filtert fremde und unerwünschte Treffer heraus.
- Abfragen werden geprüft.
- Download: SHA-256 und Größe stimmen; ein Redirect auf einen fremden Host wird nicht kontaktiert.
- Fehlerfälle: zu groß, 429 mit Retry-After, 401, 404, leere Datei, Timeout, unerreichbar, http, Login im Link, fremder Port, ungültiges JSON.
- Provider-Einträge ergeben gültige 097-Eingaben; die Lizenz bleibt `unreviewed`.

## Grenzen und nächste Schritte

- Es gibt noch keinen echten Adapter. NASA (099), Pixabay (100), Wikimedia Commons (101) und Pexels (102, optional) setzen diese Schnittstelle um. Jeder bringt eigene Hosts, Nutzungsbedingungen mit Prüfdatum und Tests mit.
- Die Schlüssel für Pixabay und Pexels kommen später, nur serverseitig und nur nach Freigabe.
- `searchAll` hat keinen eigenen Cache und keine Quotenverwaltung. Die kommen mit den Adaptern (Quota) und 105 (Cache).
- Keine API und keine Oberfläche: Die Galerie folgt in 104.
- Keine Migration, keine Kosten.
