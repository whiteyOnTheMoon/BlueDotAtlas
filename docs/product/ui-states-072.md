# 072 – Verständliche Fehler- und Leerzustände

Stand: 13.12.2026 · DEC-103 · Issue [#96](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/96)

Abnahme: Bei API-Fehlern bleibt der Wizard steuerbar und zeigt die mögliche nächste Aktion.

## Bibliothek

**Texte und Regeln** stehen rein in `packages/core/src/ui-states.ts`. Jeder Zustand hat:

- Titel und Erklärung,
- optional einen Satz zur Datensicherheit („Nothing was lost.“),
- mindestens eine nächste Aktion.

`uiStateKindForStatus` übersetzt HTTP-Status unserer API in Zustände:

| Status | Zustand |
| --- | --- |
| 401 | `session_expired` |
| 404 | `not_found` |
| 409 | `edit_conflict` |
| 400, 413, 415 | `invalid_input` |
| 502, 504 | `provider_unavailable` |
| sonst | `service_unavailable` |

**Komponente** `apps/web/src/components/ui-state.tsx` (`<UiState>`):

- Fehler sind `role="alert"` mit durchgezogenem Rand und „!“. Leerzustände sind `role="status"` mit gestricheltem Rand und „i“. Die Unterscheidung hängt also nicht nur an der Farbe.
- Es erscheinen nur Aktionen, für die der Bildschirm einen Link oder Handler übergibt. Kein Button tut nichts.
- Die erste verfügbare Aktion ist primär.

**Übersichtsseite** `/admin/ui-states`, nur für Admins: zeigt alle 11 Zustände nebeneinander.

| Zustand | Wofür | Nächste Aktion |
| --- | --- | --- |
| `session_expired` | abgelaufene Sitzung | Sign in again, Try again |
| `service_unavailable` | Server oder DB antwortet nicht | Try again, Back to dashboard |
| `provider_unavailable` | Nachrichten-, Medien- oder Stimmanbieter fällt aus | Try again, Back to dashboard |
| `not_found` | archiviert oder veralteter Link | All projects, Back to dashboard |
| `edit_conflict` | in anderem Tab geändert | Discard and reload stored version |
| `invalid_input` | Eingabe abgelehnt | Try again |
| `invalid_source` | ungültige oder nicht freigegebene Quelle (für M06) | Edit source |
| `no_results` | Filter oder Suche ohne Treffer | Clear filters |
| `missing_media` | noch keine Medien in der Version | Open Media Library |
| `render_failed` | Render-Job fehlgeschlagen | View render details, Try again |
| `empty` | noch nichts angelegt | Create |

## Eingebaut

**Studio, Laden scheitert:**

- Der Zustand erscheint mit „Try again“, „Sign in again“ (nur bei 401), „Back to dashboard“ und „All projects“.
- Die sieben Schritte bleiben als Navigation sichtbar („Not loaded“).
- „Try again“ lädt nach, ohne die Seite neu zu laden.

**Studio, Speichern scheitert:**

- Je nach Status erscheint `session_expired`, `edit_conflict` oder `service_unavailable` mit „Retry autosave“ und „Discard and reload stored version“.
- Der lokale Text bleibt erhalten, die Kopfzeile zeigt „Not saved“.
- Seitenleiste und Vor/Zurück bleiben benutzbar.

**Weitere Stellen:**

- Dashboard: „Projects cannot be loaded right now“ mit „Try again“, und „No projects yet“ mit „Start a new video“.
- Projektliste: „No projects found“. Ist ein Filter aktiv, gibt es „Clear filters“.
- Render-Warteschlange:
  - Abgelehnte Anfrage: `service_unavailable` mit Detail.
  - Neuester Job fehlgeschlagen: `render_failed` mit Fehlercode und Sprung zur Jobliste.

`invalid_source`, `missing_media` und `provider_unavailable` sind vorbereitet. Angebunden werden sie mit den Quellen (M06) und der Medienbibliothek.

## Nachweis

- **Unit-Tests** `packages/core/tests/ui-states-072.test.mjs`:
  - Jeder Zustand hat Titel, Text und eine bekannte Aktion.
  - Alle in der Roadmap genannten Situationen sind abgedeckt.
  - Fehlerzustände sind `alert` mit Satz zur Datensicherheit, Leerzustände `notice`.
  - Die Zuordnung der HTTP-Status stimmt.
- **Chromium** `scripts/check-wizard-032.mjs`:
  - Wizard-API liefert 503: Der Zustand samt Satz zur Datensicherheit erscheint. Sieben Schritt-Links bleiben, der Wechsel zu Script Studio klappt. „Try again“ lädt das Studio, und der Zustand verschwindet.
  - Speichern liefert 401: `session_expired` mit „Sign in again“ auf `/admin/login`. Der Text bleibt, die Kopfzeile zeigt „error“. „Retry autosave“ speichert, sobald die API wieder antwortet.
  - `/admin/ui-states` zeigt 11 Zustände.
