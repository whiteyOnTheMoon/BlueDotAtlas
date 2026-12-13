# 076 – Quellen-Verwaltungsoberfläche

Stand: 13.12.2026 · DEC-107 · Issue [#100](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/100)

Abnahme: Eine Quelle lässt sich anlegen, deaktivieren und bearbeiten, ohne erneut pro Video konfiguriert zu werden.

## Wo

Studio-Schritt 2 „News Sources“ (`/admin/projects/<id>/studio/news-sources`) zeigt unter den Schrittnotizen das **Quellenregister**. Das Register ist für alle Projekte dasselbe. Eine Änderung in einem Projekt gilt sofort für alle anderen, nichts wird pro Video eingestellt. Grundlage ist das Quellenmodell aus [075](sources-075.md).

## Karten

Jede Quelle ist eine Karte mit diesen Angaben:

- Name
- Typ (RSS/API)
- Status (Active/Inactive, inaktive Karten gestrichelt)
- Adresse
- letzter erfolgreicher Abruf
- Intervall
- Schlüssel
- Nutzungsauflagen

Beim Schlüssel steht nur „Referenced as `BDA_SOURCE_…` (value stays on the server)“ oder „None“.

Knöpfe: **Test**, **Activate/Deactivate**, **Edit**. Über der Liste steht **+ Add source** mit Formular. Ist das Register leer, erscheint der gemeinsame Leerzustand (072) mit einer Aktion zum Hinzufügen. Lade- und Sitzungsfehler zeigen ebenfalls die 072-Zustände, mit „Retry“ und „Sign in again“.

## Warnungen in Klartext

`sourceWarnings` (core) erzeugt je Karte Hinweise (Note) und Warnungen (Warning):

| Code | Wann |
| --- | --- |
| `inactive` | Quelle ist aus: kein Abruf, keinem Video angeboten |
| `api_key_missing` | API-Quelle ohne Schlüssel-Referenz (kann so nicht aktiviert werden) |
| `insecure_http` | Adresse ohne https |
| `never_fetched` | aktiv, aber noch kein erfolgreicher Abruf |
| `overdue` | letzter Erfolg älter als drei Intervalle |
| `fetch_not_connected` | Seit 081 nur noch bei API-Quellen: ihr Live-Test kommt mit 082 |

Formularfehler nennen das Feld und die Regel. Die eingegebenen Werte werden nie zurückgegeben. Ein Schlüssel im Referenzfeld erzeugt den Hinweis: „enter only the NAME of the server-side key … never the key itself“.

## Test-Knopf

„Test“ lädt die Quelle neu vom Server, berechnet die Warnungen neu und meldet „Configuration checked …“. Es wird **kein Feed abgerufen** und keine externe Anfrage gesendet. Der echte Abruftest folgt mit dem RSS-Adapter (077) und der sicheren URL-Prüfung (081). Das sagt auch der Hinweis `fetch_not_connected` auf jeder Karte. **Seit 081** rufen eingebaute und eigene RSS-Quellen den Feed live ab ([Doku](custom-rss-081.md)); nur API-Quellen prüfen weiter nur die Konfiguration.

## API

Beide Routen verlangen eine Admin-Sitzung. Änderungen verlangen zusätzlich Same-Origin, JSON und höchstens 8 KB. Antworten enthalten `SourceDto` plus `warnings` und nie einen Schlüsselwert.

| Route | Methoden |
| --- | --- |
| `/api/v1/sources` | `GET` (optional `?active=true`), `POST` |
| `/api/v1/sources/<id>` | `GET`, `PATCH` |

Andere Methoden liefern 405, ebenfalls erst nach der Sitzungsprüfung (064). Löschen hat noch keine Oberfläche. Der Dienst kennt das weiche Löschen aus 075.

## Tests

- `packages/core/tests/sources-076.test.mjs`: Warnungen und Grenzen (genau drei Intervalle sind noch nicht überfällig).
- `scripts/check-sources-076.mjs` (Chrome, in `ui-review-073-check.yml`):
  - Leerzustand
  - RSS anlegen (Standard: inaktiv)
  - zwei Schlüssel-Formate, eine URL mit `api_key=` und eine aktive API ohne Referenz werden abgewiesen, gespeichert wird nichts
  - API mit Referenz anlegen
  - Aktivieren, Deaktivieren, Bearbeiten und Test
  - dasselbe Register im zweiten Projekt
  - kein Schlüsselwert in API-Antworten oder Seite
  - 401 ohne bzw. mit gefälschter Sitzung, 403 bei fremder Herkunft
- Der 073-Review prüft Schritt 2 mit Karten zusätzlich mit axe (WCAG 2.1 AA) in 1440/1024/768.

## Grenzen

- Keine Abrufe, keine echten Quellen, keine Kosten.
- Echte Pilotquellen (NASA, NOAA …) werden in 078–080 angelegt.
- Ein Änderungsprotokoll je Quelle folgt mit 084.
