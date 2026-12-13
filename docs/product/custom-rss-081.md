# 081 – Benutzerdefinierte RSS-Quellen sicher hinzufügen

Stand: 13.12.2026 · DEC-112 · Issue [#105](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/105)

Abnahme: Private Netzwerkziele und ungeeignete Inhalte werden abgewiesen.

## Schutz gegen SSRF (`@bluedotatlas/providers/rss`, `safe-url.ts`)

Eine frei eingegebene Feed-Adresse durchläuft drei Stufen.

### 1. Adresse prüfen (`checkFeedUrl`, ohne Netz)

- Nur `http` und `https`, keine Zugangsdaten in der Adresse, nur die Ports 80 und 443.
- Interne Namen sind verboten:
  - `localhost`;
  - Namen ohne Punkt (z. B. `intranet`);
  - Endungen `.localhost`, `.local`, `.internal`, `.intranet`, `.lan`, `.home`, `.corp`, `.home.arpa`, `.localdomain`.
- IP-Adressen in der URL müssen öffentlich sein. Das gilt auch für Schreibweisen, die der URL-Parser normalisiert (`2130706433`, `0x7f.0.0.1`, `[::ffff:127.0.0.1]`).

### 2. Namen auflösen (`assertPublicHost`)

- **Jede** Adresse, auf die der Name zeigt, muss öffentlich sein. Ein einziger privater Eintrag führt zur Abweisung.
- Geprüft wird beim Speichern, beim Start jedes Abrufs und **bei jedem Redirect-Ziel, bevor es angefragt wird**.

### 3. Beim Verbindungsaufbau prüfen (`safeFeedFetch`)

- Der Abruf läuft über einen eigenen undici-Agent (7.30.2) mit einem `connect.lookup`, der nicht öffentliche Antworten verweigert (`EPRIVATEADDRESS` → Feed-Fehler `private_address`).
- Eine DNS-Antwort, die sich zwischen Prüfung und Verbindung ändert (DNS-Rebinding), erreicht deshalb keine interne Adresse.

### Was nicht öffentlich ist

- **IPv4:** alle Sonderbereiche nach RFC 6890:
  - 0/8, 10/8, 100.64/10, 127/8, 169.254/16 (inkl. Cloud-Metadaten 169.254.169.254), 172.16/12, 192.168/16;
  - Dokumentations- und Benchmarknetze;
  - Multicast und reservierte Bereiche.
- **IPv6:** nur globales Unicast `2000::/3` ist erlaubt. Ausgenommen davon sind Dokumentation, Teredo, 6to4 und ORCHID. IPv4-gemappte Adressen werden nach IPv4 beurteilt.

## Ungeeignete Inhalte

Diese Grenzen stammen aus dem Adapter (077) und gelten für jeden Hop:

- höchstens 5 Redirects, nie von https auf http;
- 15 s Zeitlimit, 5 MB Größenlimit;
- nur Feed-Inhaltstypen. Eine HTML-Seite wird mit `unsupported_content` abgewiesen.

Weiter gilt:

- `<!ENTITY>` wird abgewiesen.
- Es gehen keine Cookies und keine Zugangsdaten mit.
- Fehler tragen nur feste Codes, nie die Adresse oder den Inhalt.

## Oberfläche und API

- **„+ Add source“** (Add-Source-Dialog) und **Bearbeiten**:
  - Unsichere Adressen werden mit Begründung abgewiesen, z. B. „Address: The address points to a private or reserved network.“
  - Die API antwortet mit `400 unsafe_url`, Feld `baseUrl`. Die abgewiesene Adresse wird nicht zurückgegeben. Es wird nichts gespeichert.
- Ein Name, der beim Speichern nicht auflösbar ist, wird gespeichert. Jeder Abruf prüft erneut.
- **„Test“ für eigene RSS-Quellen:**
  - ruft den Feed jetzt live ab, mit allen Schutzstufen;
  - zeigt bis zu 5 Einträge mit Link und Datum;
  - speichert den letzten Erfolg.
- API-Quellen bleiben bis zum Credential-Dienst (082) ohne Live-Test (409). Der Hinweis `fetch_not_connected` gilt nur noch für sie.

## Prüfung

- `packages/providers/tests/safe-url-081.test.mjs` (6 Tests):
  - Adressklassen IPv4/IPv6/gemappt, statische Regeln und Auflösung.
  - Redirect auf 169.254.169.254 wird abgewiesen, **ohne dass das Ziel angefragt wird**.
  - HTML, Übergröße und Zeitüberschreitung.
  - Echter Socket-Test gegen einen lokalen Server: Loopback wird auch dann abgewiesen, wenn die Namensprüfung umgangen wird (Rebinding-Fall).
- `scripts/check-sources-081.mjs` (Chrome, CI mit `BDA_081_LIVE=1`):
  - 10 unsichere Adressen im Formular und in der API abgewiesen, ebenso beim Bearbeiten.
  - Ein öffentlicher Feed wird gespeichert und live getestet.
  - Eine HTML-Seite wird im Test abgewiesen.

## Grenzen

- Kein automatischer Abruf (083) und keine Speicherung der Einträge (085).
- Ausgehende Proxys werden für eigene Feeds nicht genutzt; der Server verbindet sich direkt.
