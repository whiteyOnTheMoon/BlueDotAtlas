# 082 – API-Schlüssel serverseitig und Provider-Test

Stand: 13.12.2026 · DEC-113 · Issue [#106](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/106)

Abnahme: Ein ungültiger Key wird erkannt; ein gültiger Key erscheint nie im Frontend-JSON.

## Wo der Schlüssel liegt

- Der Wert liegt **nur auf dem Server**, als Umgebungsvariable der Web-App. Der Name dieser Variable ist die Schlüsselreferenz der Quelle (`BDA_SOURCE_…`, seit 075).
- Die Datenbank und alle Antworten enthalten nur diesen Namen.
- `resolveCredential` liest ausschließlich Namen nach dem Muster `BDA_SOURCE_[A-Z0-9_]+`. Eine Referenz kann also nie auf andere Server-Geheimnisse wie `DATABASE_URL` oder Sitzungsschlüssel zeigen.
- Neue Schlüssel werden vom Betreiber in der Umgebungsdatei der Web-App auf dem VPS eingetragen. Dafür gilt die übliche Freigabe je VPS-Schritt. Die Oberfläche nimmt keine Schlüsselwerte an; das blockiert schon 075.

## Provider-Test (`@bluedotatlas/providers/credentials`)

- Ein Schlüssel wird nur gegen einen **geprüften Anbieter** getestet, mit festem Host, fester Testadresse und bekanntem Verfahren. Er geht also nie an eine Adresse, die jemand eingetippt hat.
- Erster Anbieter: **NASA Open APIs** (`api.nasa.gov`):
  - Test über `GET /planetary/apod?api_key=…`.
  - Das Kontingent kommt aus `X-RateLimit-Remaining` und `X-RateLimit-Limit`.
- **Ergebnis** (`CredentialTestResult`): Status, HTTP-Status, Dauer in ms, Prüfzeit und Kontingent. **Nie** der Schlüssel, auch nicht in Fehlertexten.

| Status | Bedeutung |
| --- | --- |
| `valid` | Der Anbieter hat den Schlüssel angenommen (2xx). Auch bei 5xx, wenn das Schlüssel-Gateway ein Kontingent meldet: Dann ist der Schlüssel gültig, nur der Dienst dahinter war gestört (in der CI beobachtet: APOD mit HTTP 503). |
| `invalid` | Der Anbieter hat ihn abgelehnt (401/403). |
| `missing` | Auf dem Server ist kein Wert gesetzt. **Es wird nichts gesendet.** |
| `rate_limited` | Das Kontingent ist aufgebraucht (429). |
| `unreachable` | Der Anbieter ist nicht erreichbar; der Schlüssel wurde nicht beurteilt. |
| `unexpected_response` | Eine andere Antwort, auch ein Redirect; der Schlüssel wurde nicht beurteilt. |

- Redirects werden nicht verfolgt. Zeitlimit 15 s. Der Antwortinhalt wird verworfen.
- Der APOD-Dienst hinter dem Gateway ist gelegentlich langsam oder gestört (in der CI beobachtet: 503 und Zeitüberschreitung). Dann meldet der Test „unreachable“ bzw. „unexpected_response“ und beurteilt den Schlüssel nicht. Die CI verlangt deshalb zwingend nur die Erkennung des ungültigen Schlüssels.

## Oberfläche und API

- API-Quellenkarten zeigen „Key on server: Set / Not set“ und den geprüften Anbieter. Liegt die Adresse bei keinem geprüften Anbieter, steht dort „configuration check only“.
- „Test“ auf einer API-Quelle eines geprüften Anbieters:
  - Aufruf: `POST /api/v1/sources/<id>/test`.
  - Antwort: `{ credential: {status, httpStatus, durationMs, checkedAt, quota}, source }`.
  - Anzeige z. B. „Key valid … Took 312 ms. Quota: 28 of 30 requests left.“
- Bei anderen API-Adressen bleibt es bei der Konfigurationsprüfung. Der Live-Test antwortet dann mit 409, und der Schlüssel wird nicht gesendet.

## Prüfung

- `packages/providers/tests/credentials-082.test.mjs` (5 Tests):
  - Nur `BDA_SOURCE_`-Namen sind lesbar.
  - Nur geprüfte Hosts über https.
  - `valid` mit Kontingent und Dauer.
  - `invalid`, `rate_limited`, unerwartete Antwort und nicht erreichbar.
  - `missing` sendet nichts.
  - Der Schlüssel steht nie im Ergebnis, auch wenn er im Fehlertext des Netzwerks vorkommt.
- `scripts/check-credentials-082.mjs` (Chrome, CI mit `BDA_082_LIVE=1`):
  - Der Webserver bekommt drei Referenzen:
    - NASAs öffentlichen `DEMO_KEY`;
    - einen synthetischen ungültigen Schlüssel;
    - eine nicht gesetzte Referenz.
  - Zwingend: `missing` und `invalid`. Für den gültigen Schlüssel wird `valid` erwartet (bei erschöpftem DEMO_KEY-Kontingent `rate_limited`); eine Störung beim Anbieter wird gemeldet, nie als `invalid`.
  - Kein Schlüsselwert erscheint in einer der API-Antworten oder in der Seite.

## Grenzen

- Kein Speichern von Schlüsseln über die Oberfläche.
- Das letzte Testergebnis wird nicht gespeichert; Abruf- und Fehlerprotokoll folgen mit 083/084.
- Weitere Anbieter kommen erst nach eigener Prüfung der Nutzungsbedingungen hinzu.
- Keine Kosten: Der NASA-Schlüssel ist kostenlos.
