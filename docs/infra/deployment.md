# Roadmap 029 – Dauerhafter BlueDotAtlas-Compose-/Cloudflare-Betriebsentwurf

**Stand:** Featurebranch `feat/029-compose-proxy-isolation`; [Issue #46](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/46). **Betreiberbestätigte öffentliche Vorschau online und Roadmap 029 für diesen bewusst begrenzten Scope am 19.11.2026 abgenommen (DEC-043); PR #194 zur Integration nach finaler grüner CI freigegeben. Keine produktive Admin- oder Rendererfreigabe.**

**Verbindliche Betreiberentscheidung (DEC-041):** Das **einzige** VPS-Arbeitsverzeichnis ist `/home/ap/www/blueDotAtlas` (bereits vorhanden, Git dort initialisiert); der zusätzliche Staging-Klon wurde entfernt. Keine Ordner pro Branch/Issue/Meilenstein, keine zweite BlueDotAtlas-Installation. Dauerhafter Docker-Projektname **`bluedotatlas`**; Compose-Dateien heißen `compose.yml`, `compose.cloudflare.yml`, `compose.loopback.yml`. Die Roadmap-Nummer `029` dient nur der Zuordnung von Issue, Tests und CI. Bestehende andere VPS-Dienste, Tunnel, Datenbanken und Netzwerke nicht verändern. Shell-Befehle an den Betreiber nur in Subshell `(...)`, mit explizitem Projektpfad und Sicherheits-/Abbruchprüfungen. [README – VPS-Arbeitsweise](../../README.md#vps-arbeitsweise--verbindlicher-ein-projekt-standard-dec-041).

## Ausgangslage
Nach Roadmap 021–028 stehen Next.js-Webapp, Einzeladmin-Login, geschützte API, PostgreSQL/Drizzle-Migrationen, die synthetische PostgreSQL-Jobqueue und ein nur für private Testroots freigegebenes Storage-Modul bereit. **Der 027-Worker ist kein produktiver FFmpeg-/Remotion-Executor** und bleibt im Standardprofil deaktiviert. **Der 028-Storage erlaubt noch keinen produktiven `/srv/blueDotAtlas`-Root.** Render-, Publisher- und Medienrechte bleiben eigenständige Gates.

Der gemeinsame VPS beherbergt zahlreiche produktive Fremddienste. **Betreiberbestätigter neuer Read-only-Snapshot, 19.11.2026, 18:08:36 UTC:** 7,8 GiB RAM gesamt, **3,0 GiB `MemAvailable`**, 4,8 GiB benutzt, 2 GiB Swap mit 1,3 GiB Belegung, Root-Dateisystem 116G/28G benutzt/**88G frei** (24 %), **43 laufende Container**, anhand der Docker-Image-Namen **4 Cloudflared-Tunnel-Container**, **keine** nach Nginx/Caddy/Traefik/HAProxy erkannten Proxy-Container und keine aktiven Standard-Hostservices Nginx/Apache/Caddy/Traefik/Cloudflared. Dieser Test beweist **nicht**, dass keine anderen Reverse-Proxys, Tunnel-Routen oder Host-Policies existieren. Vorheriger M01-Stand: 3,9 GiB verfügbar, 89G frei. Der kleinere aktuelle freie RAM-Spielraum ist ein Planungsgate, kein Produktions-Render-Go. Bestehende Dienste, Proxy-/Cloudflare-Tunnel, Volumes und Domains dürfen nicht verändert werden.

## Lieferumfang des Entwurfs
- **Sichere Standardvariante `compose.yml`:** **dauerhaftes einzelnes** Compose-Projekt `bluedotatlas` (keine Staging-Instanz), internes `private_db`-Netz ohne PostgreSQL-Host-Port; **Web veröffentlicht standardmäßig überhaupt keinen Host-Port**. Nur bei ausdrücklich gewähltem lokalem Smoke-/Host-Test ergänzt `compose.loopback.yml` eine Bindung `127.0.0.1:<geprüfter Port>` (nicht für die Cloudflare-Tunnelvariante).
- **Spätere Cloudflare-Tunnelvariante `compose.cloudflare.yml`:** optionaler eigener `cloudflared`-Service unter dem **standardmäßig deaktivierten Profil `future-tunnel`**. Er liegt ausschließlich im `edge`-Netz und soll über `http://web:3000` an die interne Web-App senden; **weder Web noch PostgreSQL noch cloudflared benötigen veröffentlichte Hostports**. Das Tunnel-Token wird nur als externes Docker-Compose-File-Secret über `--token-file` bereitgestellt. **Neu bestätigter Betreiberstatus:** Das BlueDotAtlas-Tunnelobjekt wurde inzwischen **im Cloudflare-Dashboard angelegt**. Ob bereits ein Connector verbunden ist, ein Public Hostname existiert und die Origin-Route erreichbar ist, ist **noch nicht verifiziert**.
- `deploy/Dockerfile` und Root-`.dockerignore`: Next.js Standalone mit Monorepo-Tracing, unprivilegierter Node-Prozess, Build-Context ohne `.env*`, Media-Dateien und lokale Daten. Worker-Image nur als gesondertes `future-renderer`-Profil, **nicht** als produktive Renderfreigabe. Migration unter eigenem `maintenance`-Profil, kein automatischer produktiver Schemaeingriff.
- Web mit Read-only-Root, kleinen tmpfs, eingeschränkten Capabilities, `no-new-privileges`, Healthcheck, Restart-Regel und Budget **384 MiB / 0,25 CPU**. PostgreSQL mit eigenem Named Volume, Healthcheck, **512 MiB / 0,25 CPU**. Worker zunächst aus, Planungsgrenze **1024 MiB / 0,5 CPU**. Speicherbudgets 20 GiB Medien, 12 GiB Scratch, 4 GiB DB/WAL/Backups, 1 GiB Web sowie 40 GiB Bestandsreserve plus 12 GiB Reserve sind **nicht** schon OS-erzwungene Quoten.
- `scripts/check-compose-029.mjs`, negative Unit-Tests und `.github/workflows/compose-029-check.yml` prüfen auf einem **wegwerfbaren GitHub-Runner** YAML-Konfiguration, isolierte Container-Netze, fehlende externe DB-Ports, Rechte-/Ressourcenregeln sowie Imagebuild und synthetischen Web-/DB-Smoke. Kein Live-Dienst, keine echten Admins/Medien/Provider.

## Live-Befund: öffentlicher Browserzugriff nach DNS-Korrektur (19.11.2026)

**Betreiberseitiger VPS- und Cloudflare-Nachweis, kein eigenständig bestätigter externer Test:** Im einen Checkout `/home/ap/www/blueDotAtlas` wurde der explizite Vorschau-Start des eigenen Compose-Projekts `bluedotatlas` ausgeführt. `db` und `web` standen auf `healthy`, `cloudflared` war `running` mit **4 registrierten Tunnelverbindungen**, **0 Neustarts**, **0 erkannten Authentifizierungs- oder Netzwerkfehlern**. Cloudflare zeigte den Tunnel später als **Healthy**. Beim ersten Browseraufruf erschien **Cloudflare Error 1033**, der VPS-`curl` lieferte **HTTP 530**. Im DNS-Eintrag `studio` war die **falsche Tunnel-ID** referenziert. Der Betreiber korrigierte den DNS-Eintrag selbst; danach meldete er: **„Seite ist jetzt erreichbar.“** Das bestätigt die öffentliche Erreichbarkeit für den Betreiber. Eine unabhängige HTTPS-Abfrage durch die Assistenz war in dieser Umgebung nicht möglich. **Keine** weiteren DNS-, Tunnel-, Compose- oder Fremddienständerungen ausführen.

**Freigabegrenzen bleiben:** Es wurden keine Admin-Anmeldedaten konfiguriert, keine Migrations-/Worker-/Rendererfreigaben erteilt; der Adminlogin bleibt fail-closed. Für dauerhaften Produktivbetrieb fehlen u. a. separater Admin-Sicherheitsreview, Secret-Handhabung/Rotation (030), getestete Sicherung/Wiederherstellung (034), kontrollierter Restart/Recovery, sauberer Betriebs-/Ressourcen-Nachweis. [Issue #46](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/46) und [Draft-PR #194](https://github.com/whiteyOnTheMoon/BlueDotAtlas/pull/194) bleiben offen.

## Öffentliche Vorschau ohne Cloudflare-Access-Policy (DEC-042)

Der Betreiber wünscht zuerst **die öffentliche Startseite** auf `https://studio.ap-pixels.com`, **ohne Cloudflare Access/Zero-Trust-Policy**. Das ist eine bewusste Abgrenzung der **Vorschau**, keine Sicherheitsfreigabe für den späteren Adminbetrieb. Für die Erstansicht dürfen `BDA_ADMIN_EMAIL` und `BDA_ADMIN_PASSWORD_HASH` **nicht** konfiguriert sein; Loginversuche müssen fail-closed abgewiesen werden, die Login-UI ist dennoch über den bestehenden Link erreichbar. Ohne Admin-Datenbankmigration oder freigeschalteten Admin keine tatsächliche Anmeldung, keine Projekteingaben und keine Medienproduktion. Der öffentliche Bereich `/` ist in der Web-App schon als statische `The Planet Has a Story.`-Startseite implementiert. Kein Cloudflare-Access-Zwang für diese öffentliche Videothek; für eine später tatsächlich freigegebene Adminoberfläche ist ein anderes geeignetes Edge-/Missbrauchsschutz- und Auth-Gate erforderlich, wenn der Betreiber Access nicht nutzen möchte.

**Tunnel-Token-Datei:** Beim Docker-Compose-File-Secret wird unter Linux die private Datei aus dem Host als lesbarer Dateimount eingebunden. Das offizielle Cloudflared-Image läuft standardmäßig als Nonroot-Benutzer; `0600`-Dateien des VPS-Benutzers kann dieser nur lesen, wenn der Container über `BDA_TUNNEL_UID=$(id -u)` und `BDA_TUNNEL_GID=$(id -g)` als derselbe **nichtprivilegierte** Eigentümer läuft. Die neue Compose-Validierung lehnt fehlende/Root-UID-GID ab. Alle Secrets gehören **nur dem Benutzer** im bestehenden Projektordner zu `.env.*`-Dateien (von Git UND Docker-Build-Context ignoriert), sind `chmod 600` und werden niemals in GitHub/chat/Logs kopiert. Als öffentlich verfügbarer **fixierter Cloudflared-Tag** ist für den Vorschau-Test `cloudflare/cloudflared:2026.11.1` vorgesehen; Image-Digest/Updatepolitik vor permanentem Betrieb prüfen. Vor dem Start Namenskonflikte der vorgesehenen BlueDotAtlas-Dockerressourcen prüfen; andere Docker-Projekte keinesfalls verändern. Die Hauptanwendung erhält `APP_ORIGIN=https://studio.ap-pixels.com`; der Origin-Dienst bleibt ausschließlich `http://web:3000` im privaten BlueDotAtlas-`edge`-Netz. Eine echte Verbindung/HTTPS-Prüfung steht aus und ist **nicht** durch CI belegt.

**Betreiberseitiger Ein-Kommando-Start der öffentlichen Vorschau (nicht vom CI gestartet):** `bash scripts/start-public-preview.sh` in `/home/ap/www/blueDotAtlas`. Der geprüfte Skriptpfad akzeptiert nur den bestehenden 029-Git-Branch mit sauberem Tracked-Status und der unveränderten alten `vps-audit-output.txt`, verlangt einen interaktiven TTY und lehnt vorhandene BlueDotAtlas-Container/Volumes/Netzwerke ab. Er erstellt **nur beim ersten Aufruf** drei Git-/Docker-ignorierte private Dateien im bereits vorhandenen Projektordner: `.env.bda.db` (zufälliges DB-Passwort), `.env.bda.web` (`DATABASE_URL`/exakte HTTPS-`APP_ORIGIN`, **keine** Admin-Konfiguration) und `.env.bda.tunnel.token` (vom Betreiber verdeckt eingegebener Token des **bestehenden** Tunnels). Alle 0600, Eigentümer der aufrufende Nicht-Root-Benutzer. Erst nach `docker compose config --quiet` Build und Start **ausschließlich** der BlueDotAtlas-Dienste `db`, `web`, `cloudflared`. Worker, Migrator, Hostports, fremde Docker-/Cloudflare-Dienste bleiben unberührt. Abbruch lässt Eigentümerdateien/Ressourcen unverändert bestehen; keine automatische Bereinigung, keine Datenlöschung und **keine behauptete Online-Garantie**. Der Admin-Login bleibt mangels Credentials und Migrationsausführung *fail-closed*. Vor echtem Admin-/Dauerbetrieb sind 030/034-Gates nachzuholen.

## Noch nicht freigegebene Runtime-Secrets
Compose verlangt ausschließlich **außerhalb des öffentlichen Repos gespeicherte** Env-Dateipfade: `BDA_DB_ENV_FILE`, `BDA_WEB_ENV_FILE` und `BDA_WORKER_ENV_FILE`. **Nur die lokale Loopback-Variante** benötigt zusätzlich den ausdrücklich geprüften `BDA_BIND_PORT`. **Nur die noch deaktivierte Tunnelvariante** benötigt `BDA_CLOUDFLARED_IMAGE` als vom Betreiber geprüftes und gepinntes Cloudflared-Image (Version **≥ 2025.4.0** wegen `--token-file`) sowie `BDA_TUNNEL_TOKEN_FILE` als Pfad zu einem privat gelagerten Tokenfile (kein Tokenwert in einer Environment-Variable, im Kommando oder in Git). DB-Datei: `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`. Web-Datei: `DATABASE_URL` mit Host `db:5432`, `BDA_ADMIN_EMAIL`, `BDA_ADMIN_PASSWORD_HASH`, `APP_ORIGIN` auf später geprüften HTTPS-FQDN und `NODE_ENV=production`. Worker-Datei bleibt ungenutzt.

**Wichtig:** Normale Container-Env-Werte können für privilegierte Docker-Nutzer bei Container-Inspection sichtbar sein. Aufgabe **030** muss die reale Secretbereitstellung, Dateirechte, Rotation und Redaction separat freigeben; keine echte Konfiguration in Chat, Git, Browser oder CI-Logs ausgeben. Eine `docker compose config`-Ausgabe mit produktiven Werten gehört **nicht** in öffentliche Logs.

## Cloudflare-Architekturentscheidung 029 – Entwurf, noch kein Betreiber-Gate

Der Betreiber bestätigte am **19.11.2026**, dass die Domain bereits über **Cloudflare** verwaltet wird und er **den Tunnel für BlueDotAtlas bereits im Cloudflare-Dashboard angelegt hat**. Es besteht **keine Notwendigkeit, einen weiteren Tunnel zu erstellen**. Ein **Betreiber-Screenshot der Cloudflare-Tunnel-Routentabelle vom 19.11.2026** bestätigt nun eine *Published application* mit **Destination `studio.ap-pixels.com`** und **Service `http://web:3000`**. Die Tunnel-Verwaltungsmethode sowie die Verbindung/Online-Health des Connectors sind weiterhin **nicht nachgewiesen**. Aktuell sind vier ältere als Cloudflared erkannte Container vorhanden. **Diese vier bestehend betriebenen Tunnel bleiben vollständig unangetastet.** Der für das Projekt gezeigte öffentliche Hostname ist **`studio.ap-pixels.com`** (Cloudflare-Routenkonfiguration, noch kein erfolgreicher End-to-End-HTTPS-Nachweis).

**Geplanter Pfad (keine tatsächliche Infrastruktur):**

```text
Browser --HTTPS--> Cloudflare (`studio.ap-pixels.com`; Access noch offen)
                         |
                 ausgehender Cloudflare-Tunnel
                         |
        cloudflared [eigenes BlueDotAtlas-Compose edge-Netz]
                         |
                    http://web:3000
                         |
                     Next.js/API
                         |
               private_db [intern]
                         |
               PostgreSQL 16 / Queue
```

Die Verbindung vom VPS zu Cloudflare ist **ausgehend**, es werden keine zusätzlichen öffentlichen HTTP/HTTPS-/PostgreSQL-Ports vorausgesetzt. Der Container `cloudflared` hat ausschließlich Anschluss an `edge`; PostgreSQL/Worker/Migrationen ausschließlich an `private_db`; die App verbindet beide internen Netze. Das Docker-Token wird später über das **separat genehmigte** File-Secret `bda_tunnel_token` bereitgestellt; **niemals** Token oder Token-beinhaltende Installationsbefehle in den Chat, ins öffentliche Repository oder in CI-Logs kopieren. Den **bereits angelegten** Cloudflare-Tunnel kann der Betreiber im Cloudflare-Dashboard (Networking → Tunnels → vorhandener BlueDotAtlas-Tunnel → Routes → Published application) später mit einer expliziten Public-Hostname-Route auf die Origin-URL `http://web:3000` konfigurieren – **nur wenn der Connector im BlueDotAtlas-Compose-`edge`-Netz läuft**. **Die Route ist inzwischen im Cloudflare-Dashboard als konfiguriert nachgewiesen (`studio.ap-pixels.com` → `http://web:3000`); eine aktive Connector-Verbindung oder tatsächliche Origin-Erreichbarkeit ist nicht nachgewiesen.** Für einen auf dem Host laufenden oder einem fremden Docker-Netz zugeordneten Connector ist `web:3000` **nicht automatisch erreichbar**. Keine neue Tunnelanlage und keine Änderung bestehender Tunnel; Aktivierung erst nach der konkreten Cloudflare-/VPS-Betriebsfreigabe. Ob die Adminoberfläche zusätzlich durch Cloudflare Access geschützt wird, welche Seiten öffentlich bleiben, und welche kostenfreien/vertragskonformen Features möglich sind, gehört vor Aktivierung zur gesonderten Sicherheitsabnahme; die eigene Admin-Authentifizierung bleibt erforderlich.

**Konfigurationstypen (alle nur für spätere freigegebene Nutzung):**
- Basis: `compose.yml` – **keine** Hostports und keine laufende Cloudflare-Verbindung.
- Lokales CI/Host-Testoverlay: `compose.yml` + `compose.loopback.yml` – **genau ein** Loopback-Web-Port, kein Tunnel.
- Künftiges Tunneloverlay: `compose.yml` + `compose.cloudflare.yml`, ausdrücklich `--profile future-tunnel` – **kein Web-Hostport**, Tunnel **nur** per geprüftem Image und externem Tokenfile. Das Worker-Profil `future-renderer` und die Wartungsmigration bleiben deaktiviert.

**Ausstehende Betreiberentscheide:** **bereits gezeigter Hostname `studio.ap-pixels.com`** als final beabsichtigte Admin-/Studio-Adresse bestätigen; Public-/Admin-Zugriffspfad, **vorhandenes Tunnelobjekt auf Verwaltungstyp und Connector-Status prüfen (NICHT neu anlegen)**; die angelegte Route **nicht voreilig ändern**; geprüftes Cloudflared-Image/Digest, Secret-Staging 030, Proxy-/Secure-Cookie-Abnahme, Restart-/DB-/Backup-Tests. **Keine** Zugangsdaten, neue DNS-Einträge, Domains oder Gebühren durch diesen Entwurf.

Technische Grundlage: [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/), [`--token-file` ab Version 2025.4.0](https://developers.cloudflare.com/tunnel/reference/run-parameters/), [Cloudflare Access für selbst gehostete Anwendungen](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Referenzen sind keine Belege für eine bereits laufende BlueDotAtlas-Route.

## Übergabe: vorhandener Cloudflare-Tunnel

Der Betreiber hat das Tunnelobjekt bereits im Cloudflare-Dashboard angelegt. **Status:** Tunnelobjekt **angelegt** und Route **`studio.ap-pixels.com` → `http://web:3000` im Betreiber-Screenshot belegt**; der Connector-Status **„Connected“**, erfolgreiche **HTTPS-Erreichbarkeit** und produktive Freigabe sind **noch offen**. Die konkrete Checkliste steht in [`cloudflare-existing-tunnel-029.md`](cloudflare-existing-tunnel-029.md). Dort wird ein **remote-managed** Dashboard-Tunnel vom abweichenden **locally-managed** Credentials-JSON-Verfahren unterschieden. Das vorhandene Compose-Overlay mit `--token-file` unterstützt nur **remote-managed** Tunnel und erfordert cloudflared **ab Version 2025.4.0**. Die laufenden vier älteren Tunnelcontainer liefern keinen Nachweis für einen neuen BlueDotAtlas-Connector.

**Nächster unsensibler Abgleich:** Im Cloudflare-Dashboard unter **Overview** prüfen, ob der vorhandene Tunnel/Connector bereits *Connected* ist. Die *Published application* `studio.ap-pixels.com` mit Origin `http://web:3000` ist im **Routes**-Screenshot bereits belegt; **keinen zusätzlichen DNS-/Tunnel-/Route-Schritt automatisch ausführen**. Der Hostname wird vor der endgültigen öffentlichen Adminfreigabe nochmals bestätigt. Nicht vorgreifen: die Origin `http://web:3000` funktioniert nur aus einem Connector im BlueDotAtlas-`edge`-Docker-Netz, **nicht** aus einem isolierten fremden Host/Compose-Netz. Für die Admin-Oberfläche braucht es vor dem öffentlichen Aktivieren einen geeigneten Cloudflare-Access-Schutz und einen geprüften Ende-zu-Ende-HTTPS-/SameSite-/Secure-Cookie-/CSRF-Test.

## Optionaler nächster Messschritt auf dem echten VPS (ohne Änderungen)

**Es gibt derzeit keinen SSH-Zugriff über die GitHub-Verbindung.** GitHub-Actions-Runner sind **nicht** der Produktiv-VPS. Alle oben beschriebenen bisherigen CI-Messwerte stammen ausschließlich aus isolierten Wegwerfcontainern. Erst ein durch den Betreiber *auf dem wirklichen VPS* ausgeführtes Audit ist ein neuer Betriebsnachweis.

Das bereits in 012 abgenommene Skript [`scripts/audit-vps.sh`](../../scripts/audit-vps.sh) liefert allgemeine, bereits datensparsame CPU-/RAM-/Disk-/Containerzahlen. Ergänzend wurde für 029 das [`scripts/audit-deploy-029.sh`](../../scripts/audit-deploy-029.sh) erstellt: Es **liest nur** `/proc`, `df`, `nproc`, `systemctl is-active`, `docker ps`/Docker-Netzwerkanzahlen und `ss -lnt` und **verändert keine Container, Dateien, Ports oder Proxy-Routen**. Es zeigt *ausschließlich aggregierte Zahlen*, mögliche Host-Reverse-Proxy-Services und den Beleg, ob ein vom Betreiber **selbst gewählter** Port aktuell als Listener/Mapping sichtbar ist. Es liest/zeigt keine IPs, Hostnamen, Container-/Compose-/Volume-/Netzwerknamen, TLS-Schlüssel, Env-Werte oder Tunnel-Konfiguration.

Nur **wenn diese Skripte bereits als geprüfte Kopie auf dem Ziel-VPS vorliegen**, können diese zwei lokalen Befehle ausgeführt werden:

```bash
bash scripts/audit-vps.sh
bash scripts/audit-deploy-029.sh
```

Optional nach privater Portwahl: `bash scripts/audit-deploy-029.sh <KANDIDATENPORT>`. **Nicht** zur Ausführung von ungeprüftem Code mit `curl | bash` oder zu einer GitHub-CI-Inventur auf dem falschen Host verleiten lassen. Falls der BlueDotAtlas-Checkout noch nicht existiert, zuerst einen vertrauenswürdigen, kontrollierten Transfer des überprüften Skripts organisieren und keine produktiven Verzeichnisse überschreiben.

**Auswertung ohne Veröffentlichung sensibler Infrastrukturdetails:** Ergebnisse lokal sichten und bei Bedarf vor Übermittlung bereinigen. Nicht als Rohdatei ins öffentliche Repository/PR oder in öffentliche CI-Artefakte schreiben. Die Ausgabe enthält keine Routendetails; die konkrete Host-/DNS-/Tunnel-/TLS-Konfiguration muss separat von der Betreiberseite unter Geheimhaltung geprüft werden. Ein Port mit „NONE OBSERVED“ ist **nicht reserviert** und die Erreichbarkeit eines hostseitigen Loopback-Ports aus Docker-/Cloudflare-Netzwerk-Namensräumen bleibt offen.

**Nachweise der 029-Audit-Vorbereitung:** CI kontrolliert `bash -n` und `scripts/check-deploy-audit-029.mjs` als rein statische, privacy-bewusste Prüfung, **führt das VPS-Audit aber ausdrücklich nicht auf einem GitHub-Runner aus**.

## CI-Regression: serielle Monorepo-TS-Builds

Im unabhängigen `monorepo-bootstrap-check` am 19.11.2026 trat unter parallelem `pnpm -r build` sporadisch ein TypeScript-Fehler auf: Worker und Web starteten gleichzeitig erneute `packages/db`-Builds, sodass `packages/db/dist/queue.d.ts` kurzzeitig als **kein Modul** gelesen wurde (`TS2306`). Die isolierte 029-Compose-CI hatte denselben Quellstand parallel bereits erfolgreich gebaut. Das Root-`package.json` führt deshalb `pnpm build` und `pnpm typecheck` mit `--workspace-concurrency=1` aus. Damit werden verschachtelte Build-Skripte nicht gleichzeitig auf denselben TypeScript-Output losgelassen. Diese Änderung betrifft den CI-/Monorepo-Ablauf, **nicht** den VPS oder produktive Container und benötigt die Wiederholung sämtlicher betroffener Checks auf dem finalen PR-Head.

## Live-Abnahmecheck ohne VPS-Änderung (029)

Nach dem erfolgreichen öffentlichen HTTPS-Browser-Test wird der Ist-Zustand **nur lesend** über [`scripts/verify-live-029.sh`](../../scripts/verify-live-029.sh) geprüft. Der Betreiber verwendet den **einen** bereits bestehenden Checkout `/home/ap/www/blueDotAtlas` und führt `( cd "$HOME/www/blueDotAtlas" || exit 1; bash scripts/verify-live-029.sh )` aus. Das Skript prüft ausschließlich Docker-Compose-Labels des Projekts `bluedotatlas`, den Lauf-/Health-/Restart-/Memory-Status der **genau drei** Services `db`, `web`, `cloudflared`, die erwartete Trennung zwischen `edge` und dem `internal: true`-`private_db`-Netz, das eine Datenbankvolume und fehlende Hostport-Veröffentlichungen. Anschließend wird die tatsächliche `https://studio.ap-pixels.com/`-Startseite mitsamt erwartetem Inhalt per TLS-geprüftem `curl` abgerufen und anonymes `/api/admin/session` muss **401** zurückgeben. Keine Log-/Token-/Environment-Ausgabe, kein Docker-Neustart, keine extra Datei, keine neuen Ordner. Das Skript prüft die Docker-Hostkonfiguration, **nicht** alle potenziellen Zugänge von anderen externen Hosts/Cloudflare-Diensten; für einen strengen Netzwerkbeweis wäre ein separat freigegebener **externer** Prüfschritt nötig.

**Nicht in diesem Prüflauf enthalten:** Disruptionstest `restart` oder `stop`, DB-Migration, echte Admin-Anmeldung, Recovery aus Backup, DB-Queue unter Last, Limits über Zeit, Cloudflare-DNS-Änderung oder weitere Fremdprojekte. Diese Operationen erfordern eine gesondert vereinbarte Betriebs-/Sicherheitsabnahme; 030/034 bleiben eigene Roadmap-Aufgaben. GitHub Actions testet **nur die Syntax und die statischen Safety-Invarianten** des Live-Skripts; niemals das echte VPS-Skript gegen GitHub-Runner ausführen. Auch bei PASS bleibt 029 **offen**, bis die ausstehenden akzeptierten Gates nachgewiesen sind.

## 029-Live-Verifikation – false-negative Netzwerkprüfung korrigiert (19.11.2026)

Der erste **rein lesende** VPS-Lauf von `scripts/verify-live-029.sh` stoppte mit `db: FAIL – status, limits, networking or published ports differ from the review.`. Die darauf folgende **gezielte** Betreiber-Docker-Inspektion des **einzigen** `bluedotatlas`-DB-Containers ergab `Running=true`, `Health=healthy`, `RestartPolicy=unless-stopped`, `MemoryBytes=536870912`, `NetworkMode=bluedotatlas_private_db`, ausschließlich dieses private Netzwerk, `Hostports=keine`. Alle gemeldeten Realwerte entsprechen exakt `compose.yml`. **Es liegt kein durch diese Prüfung nachgewiesener Datenbank- oder Netzisolationsfehler vor.**

Das alte Skript verwendete `docker inspect -f '{{range ...}}{{println ...}}{{end}}' | sort`: Der Go-Template-Formatter liefert nach `println` eine zusätzliche Leerzeile; beim alphabetischen Sortieren wandert sie nach vorn. Da Shell-Command-Substitution nur **abschließende**, nicht führende Newlines entfernt, entsteht fälschlich eine Netzwerkabweichung. Korrektur: `awk 'NF' | sort` vor dem Vergleich. **Fremde zusätzliche Netzwerkzuordnungen bleiben erkennbar**; Tests prüfen leere Zeilen mit einem und zwei Netzen sowie einen zusätzlichen Fremdnetzeintrag. Die Korrektur betrifft ausschließlich den **lokalen Read-only-Verifikator** und sein CI-Regressionsgate. **Keine** VPS-Docker-/DNS-/Serviceänderung erforderlich. Der Betreiber hat anschließend den Checkout per Fast-Forward aktualisiert und den korrigierten lesenden Live-Test **erfolgreich bestanden** (siehe Abnahmebericht oben); 029 bleibt nur wegen der anderen offenen Gates noch in Bearbeitung.

## Realer Betreiber-Abnahmebericht 029 – PASS am 19.11.2026

**Verifizierter git-Checkout:** `/home/ap/www/blueDotAtlas`, Branch `feat/029-compose-proxy-isolation`, Commit [`4dbe774`](https://github.com/whiteyOnTheMoon/BlueDotAtlas/commit/4dbe77459f2dba3340fbb91710727439d183d749) nach erfolgreichem `git fetch` / `git merge --ff-only`. Der Betreiber führte **nur** das bereits statisch/CI-geprüfte, lesende `bash scripts/verify-live-029.sh` aus; es startete, stoppte, veränderte oder bereinigte **keine** Container.

| Live-Gate | Echtes Betreiberergebnis |
| --- | --- |
| PostgreSQL `db` | **PASS:** running, healthy, `restart: unless-stopped`, 512 MiB, nur `bluedotatlas_private_db`, kein Hostport |
| Next.js `web` | **PASS:** running, healthy, Restart-/RAM-Limits, nur die erwarteten Edge-/DB-Netze, kein Hostport |
| `cloudflared` | **PASS:** running, Restart-/RAM-Limits, nur `edge`, kein Hostport |
| PostgreSQL-basierte Queue/Netz | **PASS:** `private_db` intern, keine Docker-Publizierung, einziges eigenes Named-Volume `bluedotatlas_bda_pgdata` |
| Öffentliche Website | **PASS:** `https://studio.ap-pixels.com/` via TLS mit erwarteter HTML-Markenzeile „The Planet Has a Story.“ |
| Anonymer Admin-Sitzungsendpunkt | **PASS:** `https://studio.ap-pixels.com/api/admin/session` liefert **HTTP 401**, kein anonymer Zugriff |
| Testende | **`029 LIVE READ-ONLY CHECK: PASS`** |

**Aussagegrenze:** Die Ausgaben wurden vom Betreiber vom realen VPS geliefert, nicht von der Assistenz unabhängig ausgeführt. Der Container/Netz-Beleg ist **kein unabhängiger externer Portscan**, obwohl alle Docker-Hostportbindungen für die Projektcontainer leer sind. Die reine Konfigurationskontrolle der Restart-Policies ist **kein echter Neustart-/Recovery-Test**. Es wurden keine produktiven Admin-Cookies/CSRF-Formulare getestet, weil weiterhin **kein Admin-Konto** aktiviert ist. DB-Migrationen/Worker/Renderer bleiben deaktiviert. Secretmanagement/Rotation gemäß 030 und Backup/Restore gemäß 034 sind **getrennte** Aufgaben. Der öffentliche Vorschauzustand wird nicht als vollständige produktive Abnahme ausgegeben. **Issue #46 offen, PR #194 Draft.**

**Cloudflared-Connector-Recovery am realen VPS am 19.11.2026: PASS (gesondert freigegeben).** Der Betreiber genehmigte genau einen gezielten Neustart des BlueDotAtlas-Connectors `bluedotatlas-cloudflared-1` und führte den geprüften Befehlsblock aus. Ausgabe: `HTTPS vorher: PASS`, `Tunnel-Neustart: PASS`, `HTTPS nach Neustart: PASS`, `Anonyme Admin-Sperre: PASS`, `Web und Datenbank unverändert: PASS`, `029 TUNNEL RECOVERY: PASS`. Das Skript verifizierte vorab die eindeutige Projektservice-ID, das fixierte Cloudflared-Image `cloudflare/cloudflared:2026.11.1`, den isolierten `edge`-Netzanschluss, fehlende Hostport-Veröffentlichung sowie die Gesundheit von Web/DB. Danach wurde ausschließlich der Connector **einmalig** per `docker restart --time 10` neugestartet. Die Website war danach über HTTPS wieder erreichbar, der Admin-Endpunkt gab weiter **401** zurück, Web-/DB-Startzeitpunkte waren unverändert. **Kein** weiterer Neustart, kein Compose-Up/Down, keine Migration, kein Löschen, keine neuen Tunnel oder Serververzeichnisse. Der Nachweis ist die vom Betreiber geteilte Terminalausgabe; die Assistenz hat den realen VPS nicht selbst bedient. Ein wirklich automatischer Wiederanlauf nach Hostcrash wurde damit noch nicht erprobt. Weiterhin keine Erlaubnis für Web-/DB- oder Fremdprojekt-Neustarts; **gesonderte Betreiberfreigabe** erforderlich. Vor einem DB-Neustart ist das Backup-/Restore-Gate aus Aufgabe 034 zu klären. Ein unabhängiger externer DB-Port-Test muss ebenfalls nachweislich gegen den **richtigen Host** und nicht lediglich gegen Cloudflare-Edge-IP erfolgen; dabei keine Betreiber-Origin-IP oder Geheimnisse in öffentliche Issues schreiben.

## Gebündelter 029-Web-Recovery-Abnahmelauf – Betreiber-PASS am 19.11.2026

Auf ausdrücklichen Betreiberwunsch ist ein begrenzter Folgecheck `scripts/verify-web-recovery-029.sh` vorbereitet. Er setzt nur die **bereits freigegebene BlueDotAtlas-Preview** voraus, überprüft erneut alle `verify-live-029.sh`-Gates und ermittelt ohne Ausgabe privater IDs die Startzustände anderer Docker-Container. Anschließend wird **genau einmal nur** `bluedotatlas-web-1` neugestartet; DB, Tunnel, fremde Projekte, Volumes und Secrets werden nicht geändert. Erwartet werden gesunder Web-Container, erwartete Homepage über gültiges HTTPS, anonyme HTTP 401, unveränderte DB-/Connector-Startzeiten, Vergleich der Fremdcontainerzustände sowie abschließend ein erneuter kompletter 029-Read-only-PASS. Natürliche Fremdcontainerzustandsänderungen werden lediglich als `WARN` gemeldet. Bei Fehlschlag **kein automatischer zweiter Restart oder Rollback**; Website kann vorübergehend ausfallen. Dieser Schritt deckt **nicht** Host-Reboot/DB-Backup-Restore, produktive Admin-Anmeldung oder einen unabhängigen externen Origin-Portscan ab. **Betreiber-PASS liegt vor:** Der Nutzer hat den exakt vorgesehenen Einmallauf auf dem echten VPS ausgeführt: Preflight **PASS** (DB/Web/Connector-Netze, Health, Hostports, HTTPS, HTTP 401), `Web restart: PASS`, `Web health, HTTPS and anonymous admin 401: PASS`, `DB and Cloudflared unchanged: PASS`, nochmaliger gesamter 029-Live-Test **PASS**, Abschluss `029 WEB RECOVERY: PASS`. Es wurde **kein** fremder Docker-Container durch das Skript verändert. Allerdings meldete der integrierte Fremd-Container-Fingerprint `WARN`. **Ursachenanalyse des eigenen Prüfskripts:** `id_for()` nutzte gekürzte Docker-IDs über `docker ps -q`, `snapshot_foreign()` vollständige IDs über `docker ps -aq --no-trunc`. Der Vergleich unterschied daher die eigenen Container nicht korrekt von Fremdcontainern; die veränderte Startzeit des zuvor selbst gestarteten Webcontainers garantierte den Fingerprint-Unterschied. Fix: gleicher voller ID-Typ via `--no-trunc` in `id_for()`, regressionsgeprüft. Die Warnung **beweist keine Veränderung fremder Projekte**, aber die alte Momentaufnahme kann nicht rückwirkend als exakter Fremdprojekt-Abgleich behandelt werden. Die gezielte **read-only Nachkontrolle ohne neuen Restart** wurde anschließend vom Betreiber erfolgreich ausgeführt (siehe Nachweis unten). GitHub-CI testet das Betriebsneustartskript nur statisch, nicht gegen den echten Host.

## Reale 029-Nachkontrolle nach Web-/Connector-Recovery (19.11.2026)

**Betreiber-Ausgabe des realen VPS**, im einzigen Checkout auf Commit `cd52d68`, alle Befehle innerhalb einer Subshell und ohne weiteren Docker-Neustart:

```text
=== 029: Live-Abnahme ===
db: PASS (running, healthy, restart/limits, zero host ports, expected networks)
web: PASS (running, healthy, restart/limits, zero host ports, expected networks)
cloudflared: PASS (running, restart/limits, zero host ports, edge-only)
DB und PostgreSQL-Queue: PASS (private internal network; no host ports; dedicated volume)
HTTPS public homepage: PASS (valid TLS, expected BlueDotAtlas content)
Anonymous /api/admin/session: PASS (HTTP 401)
029 LIVE READ-ONLY CHECK: PASS
=== 029: Fremdcontainer-Nachkontrolle ===
Fremdcontainer-Zustände: PASS (Beobachtungsfenster)
=== 029: Host-TCP-Port 5432 ===
Host-Listener 5432: keiner festgestellt
029 READ-ONLY NACHKONTROLLE ABGESCHLOSSEN
```

Der gezeigte Fremdcontainer-Vergleich schließt per **vollen Docker-IDs** alle drei eigenen BlueDotAtlas-Container aus. Er zeigt unveränderte fremde Containerstartzustände **nur innerhalb des geprüften kurzen Beobachtungsfensters**. Er beweist nicht, dass kein anderer Hostprozess jemals einen fremden Container berührt hat. Der Linux-TCP-Listener-Check ergab auf `5432` keinen Listener; die Docker-Datenbank und PostgreSQL-Queue sind im privaten internen Netzwerk ohne Hostportveröffentlichung; die Cloudflare-Route verweist allein auf die Web-App. **Dies belegt die lokale Netzwerk-/Portkonfiguration**, aber **keine unabhängige externe Scanprüfung der echten Server-Origin-IP**. Cloudflare-Edge-IPs dürfen nicht als Ersatz herangezogen werden. Kein Host-/DB-Neustart, keine Secret-Ausgabe, keine Passwort-/Admin-Migration, kein Prune oder zweiter Tunnel wurden benötigt. Der Betreiber hat den Test selbst ausgeführt; die Assistenz hat den VPS nicht direkt bedient. **Technische 029-Vorschau-Gates bestanden; unabhängige Origin-Erreichbarkeitsprüfung plus Betreiberreview/PR-Abnahme verbleiben als explizite Abschlussgrenzen.**

## Externer TCP-Port-Negativtest (Betreiber-Screenshot 19.11.2026)

Der Betreiber hat per Smartphone auf **`check-host.net` → `TCP port`** eine IPv4-Zieladresse mit **Port `5432`** getestet und einen Screenshot der mehrstandortigen Ergebnisse übermittelt. Die **fünf vollständig lesbaren Zeilen** aus Wien, Baku, São Paulo, Sofia und Vancouver zeigen jeweils `Connection timed out`. Eine weitere Zeile (Paris) ist angeschnitten; weitere Standorte liegen außerhalb des Screenshots. **Kein positives TCP-Verbindungsergebnis ist im sichtbaren Screenshot belegt.** Ein `Timeout` ist ein **Negativbefund aus dem jeweiligen externen Prüfstandort**, keine beweisbare Aussage über alle Standorte, jeden Port oder jede Firewall-Bedingung. Das Ziel ist eine vom Betreiber eingegebene IPv4-Adresse, **nicht** die Cloudflare-Domain. **Betreiberbestätigung am 19.11.2026:** Das getestete IPv4-Ziel ist tatsächlich die öffentliche Origin-IP des BlueDotAtlas-VPS laut Hosting-Panel. Diese Zuordnung ist eine ausdrücklich bestätigte Betreiberangabe; die Assistenz hat keinen eigenen Zugriff auf das Hosting-Panel. Die IP-Adresse wird im öffentlichen Repo **nicht** wiederholt. Nach positiver Zuordnung schließen die mehrstandortigen externen Negativergebnisse zusammen mit lokalem `ss`-Befund (kein Hostlistener auf `5432`), keinerlei Docker-Hostportpublikation und privatem Docker-`internal: true`-Netz die Roadmap-029-Datenbank-/Queue-Nichterreichbarkeitsprüfung mit dokumentierter Aussagegrenze. Kein zusätzlicher Docker-Neustart erforderlich.

## Abgenommene 029-Vorschaugates und separat nachgelagerte Betriebsarbeiten

- **Bestanden:** Öffentliche HTTPS-Startseite, gültige TLS-Verbindung, abgewiesener anonymer Admin-Endpunkt (HTTP 401), Web/DB-Health, Netzwerk-/Port-/Ressourcenisolation im projektbezogenen Docker-Setup und **explizit erlaubter einzelner Cloudflared-Neustart mit Wiederherstellung der HTTPS-Seite**.
- **Für den abgenommenen 029-Vorschau-Scope bestanden:** Externer TCP-5432-Negativtest über mehrere Standorte gegen die vom Betreiber als VPS-Origin bestätigte IPv4 (mindestens fünf sichtbare Timeouts); lokale Hostlistener-/Docker-Isolationsprüfung; Web-/Connector-Recovery und die read-only Fremdcontainer-Nachprüfung. **Aussagegrenze:** Einzelne negative Messungen ersetzen kein kontinuierliches Monitoring und belegen nicht jeden Port/jeden Standort.
- **Getrennte spätere Betriebsarbeiten:** Host-Reboot-/Crash-Recovery, echte Admin-Session und passende Edge-/Abuse-Sicherung, DB-Restore und Rotation; keine davon war Voraussetzung der bewusst öffentlichen, nicht-adminfähigen Erstvorschau. Keine automatische Betriebsänderung durch diesen Merge. **Keine realen Tokens, Origin-IP oder Serverdetails in öffentliche GitHub-Issues schreiben.**
- **Separat nach Roadmap:** Secrets und Rotation unter **030**, Backup/Restore unter **034**. Keine Abnahme des funktionierenden Adminzugangs und kein produktiver Renderer als Teil der öffentlichen Vorschau.

## Live-Gate vor jeder Änderung des VPS
1. **Read-only inventarisieren:** aktuelle CPU/RAM/Swap/SSD/Inodes/I/O, Docker-/Volume-/Netz-Namen, veröffentlichte Ports, bestehendes Reverse-Proxy-/Cloudflare-Tunnel-Routing, TLS-Zertifikate und bestehende Datenbanken. Das GitHub-Repo allein belegt diese Details nicht.
2. **Betreiber entscheidet separat:** exakte Cloudflare-Zone und gewünschter Hostname, **eigenes BlueDotAtlas-Tunnelobjekt ohne Eingriff in bestehende Tunnel**, interne Service-URL `http://web:3000` im BlueDotAtlas-Compose-Edge-Netz, Cloudflare-Zugangsschutz für den Admin, HTTPS-/Origin-/Host-/Forwarded-Header-/Cookie-Kette, Betreiber-/Service-UID, isolierte Volumes und zulässige Änderungsliste. **Keine öffentliche Portfreigabe nötig oder geplant**. Ein optionaler Host-Loopback-Port ist nur ein separater CI-/lokaler Testpfad und nicht automatisch aus einem bestehenden Tunnelcontainer erreichbar. Ohne echten TLS-/Auth-End-to-End-Test keine Adminfreigabe.
3. **Vor Migration:** frische isolierte Migration/Drift-Prüfung, gesondert bestätigtes Backup-/Restore-Fenster, Rollback-Plan. Niemals `down -v`, Docker-Prune, Reset oder `DROP DATABASE` auf produktiven Diensten. Das CI-Cleanup mit `down --volumes` gilt **ausschließlich** für den disposable GitHub-Runner.
4. **Echte Abnahme messen:** vorgesehenes HTTPS-System erreichbar, sichere Admin-Session, fehlgeschlagene Fremdanmeldung, DB/Queue extern nicht erreichbar, kontrollierter Neustart, Healthchecks, keine fremden Beeinträchtigungen und eingehaltene Limits. Kein automatisches Publish, keine Realvideos. 030-Secretmanagement und 034-Backup/Restore bleiben eigene Aufgaben.

**Abnahmeentscheidung DEC-043:** Der Betreiber hat nach erfolgreichem echten Live-HTTPS-, Web-/Connector-Recovery-, lokalem Docker-Isolations- und externem TCP-5432-Negativtest das **Roadmap-029-Ergebnis für die öffentliche, absichtlich noch nicht-adminfähige Web/DB/Tunnel-Vorschau** und den **Merge von PR #194 bei grüner finaler CI** ausdrücklich genehmigt. Worker- und Rendererprofile bleiben aus; ein vollständiger Studio-/Admin-Produktiv-Go wurde **nicht** erteilt. Diese dokumentierte Scopegrenze ersetzt keinen späteren Admin-/Secret-/Restore-Betriebsreview.

Verbindlich: [Roadmap](../project/master-roadmap-v01-text.md), [Arbeitsvereinbarung](../project/working-agreement.md), [VPS-Audit](vps-audit.md), [Admin-Auth](../development/admin-auth.md), [Worker](../development/worker-queue.md), [Storage](../development/storage.md), [Kosten](../operations/budget-policy.md), [Rechte](../legal/rights-matrix.md).

## Neuer VPS – Einrichtung mit `scripts/setup-vps.sh` (DEC-077, 09.12.2026)

Der Altserver ist nicht mehr erreichbar. Auf dem neuen VPS wird BlueDotAtlas frisch eingerichtet; **alles** des Projekts liegt in `~/www/blueDotAtlas`.

1. **Cloudflare:** neuen Tunnel `bluedotatlas` anlegen, Route `studio.ap-pixels.com` → HTTP `web:3000`. Den bestehenden `studio`-DNS-Eintrag auf `<neue-Tunnel-ID>.cfargotunnel.com` umstellen (Cloudflare überschreibt vorhandene Einträge nicht). Alten BlueDotAtlas-Tunnel löschen, damit ein noch laufender Altserver keine Anfragen mehr erhält.
2. **Server (als `ap`):**

   ```bash
   git clone https://github.com/whiteyOnTheMoon/BlueDotAtlas.git ~/www/blueDotAtlas
   (cd "$HOME/www/blueDotAtlas" || exit 1; bash scripts/setup-vps.sh)
   ```

Das Skript prüft Benutzer, Ordner, Remote, Branch `main` und sauberen Git-Stand; legt einmalig `.env.bda.db`, `.env.bda.web` (zufälliges DB-Passwort, **kein** Admin) und `.env.bda.tunnel.token` (verdeckte Eingabe) mit `0600` an; schreibt die nicht geheimen Compose-Einstellungen nach `.env` (`COMPOSE_FILE=compose.yml:compose.cloudflare.yml`, `COMPOSE_PROFILES=future-tunnel`, Pfade, UID/GID, gepinntes `cloudflare/cloudflared:2026.11.1`); legt `.data/pgdata` an; baut `web` und `migrate`; startet `db` und `web` mit Healthcheck, führt die Migration aus und startet `cloudflared`. Bei erneutem Aufruf bleiben vorhandene Dateien und Daten unverändert; nichts wird gelöscht oder überschrieben. Danach genügen im Ordner `docker compose ps`, `docker compose logs web` usw.

**Datenbank im Projektordner:** `compose.yml` bindet `./.data/pgdata` statt des Volumes `bluedotatlas_bda_pgdata` ein. Der Ordner ist in `.gitignore` und `.dockerignore` ausgeschlossen (sonst würde der Docker-Build an den PostgreSQL-Dateien scheitern). Gehört nach dem ersten Start dem PostgreSQL-Benutzer des Containers; nicht von Hand ändern.

**Nicht Teil dieses Schritts:** Admin-Zugang, Renderer (046/063), Medien-Staging, Gemini-Key, Backups. `scripts/verify-live-029.sh` und `scripts/start-public-preview.sh` beziehen sich auf den Altserver (Volume-Name, 029-Branch) und gelten für den neuen VPS nicht. Die Renderer-Skripte prüfen bisher UID 1000; auf dem neuen VPS hat `ap` UID 1001 – das wird im Renderer-Schritt angepasst.

## Admin anlegen und Auth-Weiterleitungen hinter dem Tunnel (DEC-078, 09.12.2026)

**Fehler:** Hinter dem Cloudflare-Tunnel sieht der Next.js-Standalone-Server nur seine interne Adresse (`0.0.0.0:3000`, HTTP). Login, Logout und die Weiterleitung anonymer `/admin`-Aufrufe bauten ihre absoluten `Location`-Adressen aus `request.url` und schickten den Browser dadurch an eine unerreichbare Adresse.

**Behebung:** `apps/web/src/lib/app-origin.ts` liest die serverseitige `APP_ORIGIN` (nur reine `http(s)`-Origin ohne Pfad/Zugangsdaten); `proxy.ts`, `/api/auth/login` und `/api/auth/logout` bauen ihre Weiterleitungen daraus. Fehlt `APP_ORIGIN`, bleibt das bisherige Verhalten (lokale Entwicklung, CI). Ist `APP_ORIGIN` gesetzt, muss der Browser-`Origin` aller geschützten Formular-/API-Mutationen **exakt** dieser Origin entsprechen; der `Host`-Header wird dann nicht herangezogen. Im Produktionsmodus bleibt HTTPS Pflicht (Ausnahme nur Loopback). Die CI `compose-029` prüft im Produktions-Container mit internem `Host: web:3000`, dass `/admin` auf `APP_ORIGIN/admin/login` weiterleitet, ein Login-POST mit passender Origin nicht mit 403 abgelehnt wird und eine fremde Origin weiterhin 403 erhält.

**Admin anlegen:**

```bash
(cd "$HOME/www/blueDotAtlas" || exit 1; bash scripts/setup-admin.sh)
```

Das Skript fragt E-Mail und Passwort (12–256 Zeichen, verdeckt, doppelt) ab, berechnet den scrypt-Hash im vorhandenen `bluedotatlas-migrate`-Image (Passwort nur über stdin, nie als Argument oder Datei), schreibt `BDA_ADMIN_EMAIL` und `BDA_ADMIN_PASSWORD_HASH` (in einfachen Anführungszeichen, damit Compose die `$` nicht ersetzt) in `.env.bda.web` (0600) und erstellt **nur** den `web`-Container neu. Ein vorhandener Admin wird nur nach Rückfrage ersetzt. Datenbank, Tunnel und andere Projekte bleiben unberührt.

## Gemini für Script- und Voice-Studio (DEC-150, 14.12.2026)

Script Studio (113–118) und Voice Studio (122–129) rufen Gemini nur auf, wenn Schlüssel **und** Preise gesetzt sind. Fehlt eines davon, zeigt das Studio „nicht konfiguriert“, und es entstehen keine Kosten.

- **Schlüssel:** Er liegt nur in `.private-046/secrets/.env.gemini` (eine Zeile `GEMINI_API_KEY=…`, 0600, Eigentümer `ap`). `compose.yml` liest diese Datei für `web` zusätzlich und optional ein. Der Schlüssel wird nicht nach `.env.bda.web` kopiert und nie angezeigt.
- **Modelle und Preise** stehen in `.env.bda.web`. Die Preise sind die „Paid Tier“-Werte in USD pro 1 Mio. Tokens laut ai.google.dev/gemini-api/docs/pricing; der Betreiber trägt sie ein.

  | Variable | Bedeutung |
  | --- | --- |
  | `BDA_LLM_PROVIDER=gemini` | Gemini als Text-KI einschalten |
  | `BDA_LLM_MODEL=<Modell-ID>` | Modell der Text-KI |
  | `BDA_LLM_PRICE_INPUT_USD_PER_M=<Input-Preis Text>` | Input-Preis |
  | `BDA_LLM_PRICE_OUTPUT_USD_PER_M=<Output-Preis inkl. Thinking>` | Output-Preis |
  | `BDA_TTS_PROVIDER=gemini` | Gemini als Stimme einschalten |
  | `BDA_TTS_MODEL=gemini-2.5-flash-preview-tts` | Modell der Stimme |
  | `BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS=<Audio-Output-Preis>` | Audio-Output-Preis; am 14.12.2026 laut Betreiber-Screenshot 10.00 |
  | `BDA_LLM_MONTHLY_CAP_EUR=<höchstens 25>` | Monatslimit für LLM und TTS gemeinsam |
- **Übernehmen:** Pull, Werte in `.env.bda.web` setzen, dann nur `web` neu erstellen (`docker compose up -d --no-deps web`). `db`, `cloudflared` und der Worker bleiben unberührt.
- **Kontrolle:** Das Voice Studio zeigt den Provider als bereit, ohne dass etwas aufgerufen wird. Der erste bezahlte Aufruf ist eine Stimmprobe, die der Betreiber selbst auslöst.

## Eigene Medien hochladen (103, DEC-153)

Der Upload ist ein Opt-in-Overlay. Ohne ihn bleibt alles wie bisher, und die Upload-Seite meldet „Upload storage temporarily unavailable“.

Einrichtung als eigener Betreiberschritt:

1. Den privaten Ordner im Projektordner anlegen. Er muss dem Benutzer gehören, unter dem `web` läuft (Standard-UID 1000), und Modus 0700 haben: `mkdir -m 700 .data/media-library`.
2. In `.env` das Overlay an `COMPOSE_FILE` anhängen: `COMPOSE_FILE=compose.yml:compose.cloudflare.yml:compose.media.yml`.
3. Images bauen: `docker compose build web media`.
4. Die Migration `0026_media_uploads_103` einspielen: `docker compose --profile maintenance run --rm --no-deps migrate`.
5. Starten: `docker compose up -d --no-build --no-deps --wait web` und `docker compose up -d --no-build --no-deps media`.

Der Dienst `media` ist an diesen Regeln zu erkennen:
- er hat keine Ports und kein Internet (nur `private_db`);
- er ist read-only, ohne Capabilities und ohne `new-privileges`;
- er ist auf 0,5 CPU und 512 MB begrenzt;
- im Log stehen nur Zeilen wie `103 accepted <id>` oder `103 rejected <id> <gründe>`.

Für einen einzelnen Kontrolldurchlauf: `docker compose run --rm --no-deps -e BDA_MEDIA_ONCE=1 media`.

## Medien-Cache (105, DEC-155)

Der Cache ergänzt dasselbe Overlay `compose.media.yml` um den Dienst `media-fetch`.

- **`media-fetch`** lädt die Anbieter-Dateien, die für ein Projekt freigegeben wurden, nach `temp/fetch` im privaten Ordner.
  - Netz: Internet (`edge`) und Datenbank, keine Ports.
  - Image: `worker` ohne ffmpeg.
  - Grenzen: 0,25 CPU / 256 MB, read-only, ohne Capabilities.
  - Abrufe nur über die Host-Allowlist der Anbieter (098), höchstens 500 MB je Datei.
- **`media`** prüft jede geladene Datei wie einen Upload und legt sie als `cache/media/<sha256>.<ext>` ab. Er prüft gecachte Dateien regelmäßig neu und räumt unbenutzte, nicht referenzierte Dateien nach 14 Tagen auf.

Einrichtung als eigener Betreiberschritt, wenn 103 schon läuft:

1. Images bauen: `docker compose build web media media-fetch`.
2. Die Migrationen `0027_project_media_104`, `0028_media_cache_105`, `0029_project_media_rights_106` (Rechte pro Projekt, DEC-156) `0030_media_search_107` (erste Mediensuche, DEC-157), `0031_scene_media_108` (Szenensuche, DEC-158) `0032_media_coverage_109` (Fallbacks der Medienabdeckung, DEC-159) `0033_media_selection_110` (Medienauswahl je Szene, DEC-160) `0034_project_lifecycle_130` (Projekt-Lebenszyklus, DEC-161) `0035_project_brief_131` (Projektbasis aus Schritt 1, DEC-162) `0036_source_register_132` (Quellenrevisionen und eingefrorener Quellenstand, DEC-163) `0037_media_workflow_134` (Protokoll der Medien-Orchestrierung, DEC-165) `0038_scene_plans_135` (Szenenpläne, DEC-166) `0039_render_control_137` (Abbruchwunsch und Renderprotokoll, DEC-168) `0040_media_continue_clip_159` (Fallback „Clip läuft weiter“, DEC-183) `0041_publish_package_141` (Veröffentlichungspaket und Thumbnail, DEC-188) und `0042_youtube_upload_140` (YouTube-Upload, DEC-189) einspielen: `docker compose --profile maintenance run --rm --no-deps migrate`.
3. Starten: `docker compose up -d --no-build --no-deps --wait web`, `docker compose up -d --no-build --no-deps media` und `docker compose up -d --no-build --no-deps media-fetch`.

Im Log von `media-fetch` stehen nur Zeilen wie `105 fetch downloaded <asset-id>`, im Log von `media` `105 ready <asset-id>` oder `105 failed <asset-id> <grund>`.

Für einen einzelnen Kontrolldurchlauf: `docker compose run --rm --no-deps -e BDA_MEDIA_ONCE=1 media-fetch`, danach dasselbe mit `media`.

### Studio-Render-Worker (137, DEC-168)

„Generate Video“ in Schritt 7 legt Renderjobs an. Der Opt-in-Dienst `studio-render` (`compose.studio-render.yml`) rendert sie einzeln mit dem Scene-V1-Renderer:

- Image: das des Film-Renderers `bluedotatlas-renderer046film:local` mit FFmpeg, rsvg und Schriften.
- Grenzen: 0,5 CPU / 768 MB, read-only, ohne Capabilities, ohne Internet.
- Läuft als `BDA_WEB_UID`.
- Liest die Medienbibliothek nur lesend und schreibt Filme nach `/bda-media/rendered/jobs/`.

Ohne diesen Dienst bleibt „Generate Video“ gesperrt (`render_not_enabled`), weil `web` den Flag `BDA_STUDIO_RENDER_137` nur mit dieser Datei erhält.

Einrichtung als eigener Betreiberschritt, nur mit Freigabe:

1. Migration `0039` einspielen (siehe oben).
2. Das Film-Renderer-Image mit dem aktuellen Stand neu bauen; es enthält Worker und Renderer: `BDA_PILOT_046_GIT_SHA=$(git rev-parse HEAD) docker compose --profile vps-pilot-film-render build renderer046film`.
3. `mkdir -m 700 .private-046/studio-work` anlegen, Eigentümer `BDA_WEB_UID`.
4. `compose.studio-render.yml` an `COMPOSE_FILE` anhängen, zusammen mit `compose.media.yml` und `compose.render-046.yml`.
5. `web` neu starten: `docker compose up -d --no-build --no-deps --wait web`.
6. Den Worker starten: `docker compose --profile studio-render up -d --no-build --no-deps studio-render`.

Im Log stehen nur `137 RENDER CLAIMED|SUCCEEDED|CANCELLED|FAILED <job>`.

## YouTube-Upload, privat (140, DEC-189)

Schritt 8 lädt ein freigegebenes Veröffentlichungspaket mit einem Klick als **privates** Video auf YouTube hoch. Öffentlich stellst du es selbst in YouTube Studio. Den Upload übernimmt der Opt-in-Dienst `youtube-upload` (`compose.youtube.yml`):

- **Image und Rechte:** Worker-Image ohne ffmpeg; Internet und Datenbank; Filme nur lesend aus `/bda-media`.
- **Grenzen:** 0,25 CPU / 256 MB, read-only, ohne Capabilities.
- **Ablauf:** ein Upload nach dem anderen, fortsetzbar in 8-MB-Stücken. Ein abgebrochener Upload macht an der Stelle weiter, die YouTube bestätigt hat.

**Google einrichten (einmalig, im Browser):**

1. In der Google Cloud Console ein Projekt anlegen und die **YouTube Data API v3** aktivieren.
2. Den OAuth-Zustimmungsbildschirm einrichten: Typ „Extern“, Scopes `youtube.upload` und `youtube.readonly`. Den Veröffentlichungsstatus auf **„In Produktion“** stellen; im Testmodus läuft die Verbindung nach 7 Tagen ab.
3. Eine OAuth-Client-ID vom Typ **„Webanwendung“** anlegen. Als autorisierte Weiterleitungs-URI genau `https://<deine-studio-domain>/api/v1/youtube/callback` eintragen.
4. **Wichtig:** Videos, die über ein **ungeprüftes** API-Projekt hochgeladen werden, sperrt YouTube dauerhaft auf „privat“. Damit du sie selbst öffentlich stellen kannst, muss das Projekt das kostenlose YouTube-API-Audit bestehen (Formular „YouTube API Services – Audit and Quota Extension“). Bis dahin bleiben Uploads privat. Der manuelle Weg funktioniert immer: MP4 und Thumbnail in Schritt 8 herunterladen und Titel, Beschreibung und Tags in YouTube Studio einfügen.

**Auf dem VPS (nur mit Freigabe):**

1. Die private Datei `.private-046/secrets/.env.youtube` anlegen: Rechte `0600`, Eigentümer `BDA_WEB_UID`, nie committen, nie in den Chat. Inhalt:
   - `BDA_YOUTUBE_CLIENT_ID=…`
   - `BDA_YOUTUBE_CLIENT_SECRET=…`
   - `BDA_YOUTUBE_REDIRECT_URI=https://<deine-studio-domain>/api/v1/youtube/callback`
   - `BDA_YOUTUBE_TOKEN_KEY=` mit dem Ergebnis von `openssl rand -base64 32`

   Mit diesem Schlüssel wird das Google-Token in der Datenbank verschlüsselt. Geht er verloren, muss YouTube neu verbunden werden.
2. Migration `0042_youtube_upload_140` einspielen: `docker compose --profile maintenance run --rm --no-deps migrate`.
3. `compose.youtube.yml` an `COMPOSE_FILE` anhängen.
4. Neu bauen: `docker compose build web youtube-upload`.
5. `web` neu starten: `docker compose up -d --no-build --no-deps --wait web`. `web` liest `.env.youtube` für die Verbindung.
6. Den Uploader starten: `docker compose --profile youtube up -d --no-build --no-deps youtube-upload`.
7. Im Admin `/admin/youtube` öffnen, auf „Connect YouTube“ klicken und bei Google zustimmen.

**Sicherheit:**

- Client-Secret und Schlüssel liegen nur in der privaten Datei.
- Das Refresh-Token liegt nur verschlüsselt in der Datenbank (AES-256-GCM).
- „Disconnect“ widerruft es auch bei Google.
- Im Log stehen nur `140 UPLOAD UPLOADED|FAILED <upload-id> <code>`.
