# 084 – Quellen-Monitoring und Health-Status

Stand: 13.12.2026 · DEC-115 · Issue [#108](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/108)

Abnahme: Nicht funktionierende Quellen beeinflussen das restliche System nicht stillschweigend.

## Was gespeichert wird

Seit 083 gibt es das Abrufprotokoll `source_fetch_runs` und die Planungsfelder an `news_sources`. Für jede Quelle sind damit vorhanden:

- letzter Erfolg und letzter Versuch;
- Dauer jedes Abrufs;
- Fehlercode und HTTP-Status;
- nächste Prüfung und Fehler in Folge;
- gespeicherte Einträge.

Neu in 084:

- Der Worker protokolliert das **Feedformat** auch für eingebaute Quellen.
- Ein **Formatwechsel** wird erkannt: Die zwei neuesten erfolgreichen Abrufe haben verschiedene Formate, z. B. rss2 → atom.

## Zustände (`sourceHealthState`, core)

| Zustand | Bedeutung |
| --- | --- |
| Failing | Die letzten Abrufe sind fehlgeschlagen (Fehler in Folge > 0). Die Quelle macht Back-off. |
| Overdue | Aktiv und ohne Fehler, aber seit mehr als drei Intervallen kein Erfolg. Hinweis: Läuft der Worker? |
| Not fetched yet | Aktiv, noch kein Abruf. |
| Inactive | Abgeschaltet, nicht eingeplant. |
| Healthy | Sonst. |

„Braucht Aufmerksamkeit“ sind Quellen im Zustand Failing oder Overdue sowie aktive Quellen mit Formatwechsel.

## Oberfläche

- **`/admin/sources` („Source health“)**, nur für Admins. Je Quelle eine Karte mit:
  - Zustand;
  - letztem Erfolg, letztem Versuch mit Dauer;
  - Fehlercode als Code und als Klartext;
  - nächster Prüfung und gespeicherten Einträgen;
  - Tabelle der letzten 5 Abrufe (Ergebnis, Fehlercode, HTTP-Status, Dauer, Einträge gesamt/neu, Format).
- Eine fehlschlagende Quelle erklärt ihren Fehler und sagt, dass sie zurückweicht und die anderen Quellen weiterlaufen.
- Kopfzeile: Alarm (`role="alert"`) oder „No source needs attention.“ sowie Zählung je Zustand.
- **Dashboard `/admin`:**
  - Bei Quellen mit Handlungsbedarf erscheint ein sichtbarer Alarm, z. B. „2 sources need attention: 1 failing, 0 overdue. Open source health“.
  - Ist das Protokoll nicht lesbar, steht dort ausdrücklich, dass der Zustand unbekannt ist. Eine leere Liste wird nie als „alles gesund“ gezeigt.
  - In der Navigation steht der Link „Source health“.
- **API:** `GET /api/v1/sources/health` (nur Admin). Antwort: `{items, counts, attention}`, ohne Adressen und ohne Schlüsselreferenzen.

## Nicht still, aber isoliert

- Eine fehlschlagende Quelle bremst nur sich selbst: Back-off je Quelle (083). Der Worker macht mit der nächsten Quelle weiter.
- Dashboard, Projekte und Studio laden weiter.
- Der Fehler ist an drei Stellen sichtbar: Dashboard-Alarm, Health-Seite und Abrufprotokoll.

## Prüfung

- `packages/core/tests/source-health-084.test.mjs`: Zustände inkl. Grenzen bei drei Intervallen, Formatwechsel und Back-off-Zeiten.
- `scripts/check-source-health-084.mjs` (Chrome, CI). Synthetische Quellen mit Protokoll: gesund, fehlschlagend (2× 429), Formatwechsel, inaktiv, neu. Geprüft wird:
  - der Dashboard-Alarm mit Link;
  - alle Zustände und Angaben auf `/admin/sources`;
  - dass das Studio die fehlschlagende Quelle weiter lädt;
  - die API: anonym 401, Admin 200, POST 405, keine Adressen.
- Die UI-Review 073 prüft `/admin/sources` jetzt mit: Tastatur, 3 Breiten, axe WCAG 2.1 AA.

## Grenzen

- Kein E-Mail- oder Push-Alarm; die Anzeige ist im Admin-Bereich.
- Auf dem VPS erst sinnvoll, wenn Migration 0006 und der Worker eingerichtet sind (freigabepflichtig).
- Keine Kosten.
