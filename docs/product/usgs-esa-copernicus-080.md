# 080 – USGS-, ESA- und Copernicus-Adapter

Stand: 13.12.2026 · DEC-111 · Issue [#104](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/104)

Abnahme: Jede aktivierte Quelle hat einen funktionierenden Abruf und dokumentierte Nutzungsbedingungen.

## Ergebnis der Prüfung

| Organisation | Zugang | Ergebnis |
| --- | --- | --- |
| **USGS** | Atom-Feed „Significant earthquakes, past 30 days“ `earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.atom` | **Umgesetzt** als eingebaute Quelle `usgs-significant-earthquakes`, Thema Erde |
| ESA | RSS-Feeds auf `www.esa.int` (u. a. „Observing the Earth“) | **Geprüft, nicht aktiviert.** Feed-Adresse und Nutzungsbedingungen ließen sich hier nicht bestätigen (siehe unten) |
| Copernicus | Daten über die Copernicus-Dienste; Nachrichten auf `www.copernicus.eu` und den Dienstseiten | **Geprüft, nicht aktiviert.** Ein offizieller News-Feed und seine Bedingungen ließen sich hier nicht bestätigen |

Die Roadmap verlangt zunächst 1–2 priorisierte Schnittstellen. Priorisiert wurde USGS:

- Die Bedingungen sind klar: USGS-Inhalte sind gemeinfrei.
- Der Feed ist Atom und läuft über den vorhandenen Adapter (077), ohne zweiten Parser.
- Jeder Eintrag ist ein eigenständiges, nachrichtenwürdiges Ereignis.

## USGS – Significant earthquakes

- **Adresse:** fest im Code (`packages/providers/src/sources/usgs.ts`). Abrufe gehen nur per https an `earthquake.usgs.gov`, auch bei Redirects, ohne fremden Port.
- **Einträge:**
  - Titel (Magnitude und Ort) und Link zur USGS-Ereignisseite `/earthquakes/eventpage/<id>`.
  - Datum = letzte Aktualisierung durch USGS. Ereignisdaten sind vorläufig und werden überarbeitet.
  - Kurzfassung mit Zeit, Ort und Tiefe als reiner Text. HTML-Entitäten wie `&deg;` werden jetzt dekodiert.
  - Der Dublettenschlüssel ist die stabile Atom-ID. Ein überarbeitetes Ereignis behält ihn.
- **Intervall:** stündlich. USGS aktualisiert den Feed alle paar Minuten.
- **Nutzungsbedingungen:**
  - Von USGS erstellte Daten und Informationen sind in den USA gemeinfrei.
  - Credit „U.S. Geological Survey“ und Link auf die Ereignisseite.
  - Kein Eindruck einer Empfehlung durch USGS.
  - Karten oder Fotos Dritter brauchen vor einer Verwendung im Video eine eigene Rechteprüfung.
- **Register:** Die Quelle erscheint unter „Built-in sources“. Sie wird inaktiv angelegt und ist per „Test“ live prüfbar. Der Themenfilter „Earth“ zeigt sie zusammen mit NASA Earth Observatory.

## Prüfung

- `packages/providers/tests/usgs-080.test.mjs`:
  - Feldzuordnung, Filter fremder Links, stabile Dublettenschlüssel.
  - Hostbindung (kein http, kein fremder Host, kein fremder Port).
  - Gültiger Registereintrag mit Nutzungsbedingungen.
- Die Testdatei `usgs-significant-synthetic.atom` ist **synthetisch**: Sie hat die Struktur des USGS-Feeds, enthält aber keine echten Ereignisse.
- **Live-Abruf in der CI:** `scripts/check-usgs-080.mjs` legt die Quelle im Register an, zeigt die Nutzungsbedingungen, ruft den echten Feed ab und prüft den Themenfilter. Die CI setzt `BDA_080_LIVE=1`, ein fehlgeschlagener Abruf lässt die Prüfung also scheitern.
- **Arbeitsumgebung:** `earthquake.usgs.gov`, `www.esa.int` und `www.copernicus.eu` sind hier nicht freigegeben. Der echte Abruf wird deshalb nur in GitHub Actions geprüft.

## ESA und Copernicus – offene Punkte vor einer Aktivierung

- **ESA:** Nach unserem Kenntnisstand stehen viele ESA-Bilder unter CC BY-SA 3.0 IGO, aber nicht alle. Für Texte und Feeds gelten die Nutzungsbedingungen der ESA-Website. Vor einer Aktivierung sind am Original zu bestätigen:
  - Feed-Adresse;
  - erlaubte Nutzung der Texte;
  - Credit-Zeile;
  - Grenzen kommerzieller Nutzung.
- **Copernicus:** Die Daten stehen unter der offenen Copernicus-Datenpolitik (frei, vollständig, offen; Quellenangabe Pflicht). Ein offizieller News-Feed ist noch zu finden und zu prüfen.
- Beide brauchen für Live-Prüfungen in dieser Arbeitsumgebung eine Hostfreigabe durch den Betreiber. Bis dahin bleiben sie ungenutzt; es wird nichts aus dem Gedächtnis als geprüft eingetragen.

## Grenzen

- Kein automatischer Abruf (083) und keine Speicherung der Einträge (085).
- Keine Kosten.
- Keine Bilder: Es werden nur Metadaten übernommen.
