# 069 – Studio-Rahmen mit sieben Schritten

Stand: 13.12.2026 · DEC-100 · Issue [#93](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/93)

## Ergebnis

Jedes Projekt hat ein Studio unter `/admin/projects/<id>/studio`. Jeder der sieben Schritte hat eine eigene, teilbare URL:

| Nr. | Schritt | URL-Segment |
| --- | --- | --- |
| 1 | New Video | `new-video` |
| 2 | News Sources | `news-sources` |
| 3 | Discover Topics | `discover-topics` |
| 4 | Media Library | `media-library` |
| 5 | Script Studio | `script-studio` |
| 6 | Voice Studio | `voice-studio` |
| 7 | Video Production | `video-production` |

Die Reihenfolge und die Segmente stehen an einer Stelle: `wizardStepSlugs` in `packages/core/src/status.ts`, mit `stepNumberFromSlug` für die Rückübersetzung.

- `/studio` leitet zu `/studio/new-video` weiter.
- Die bisherige URL `/wizard` leitet ebenfalls dorthin weiter, damit alte Lesezeichen weiter funktionieren.
- Ein unbekanntes Segment zeigt „Page not found“.

## Navigation ohne Seitenneuladung

- Das Studio liegt in einem Next.js-Layout (`studio/layout.tsx`). Das Layout bleibt beim Wechsel der Kind-Route bestehen.
- Seitenleiste („Studio steps“) und Vor/Zurück-Leiste nutzen Next-`Link`. Ein Schrittwechsel lädt deshalb nur die neue Route nach. Formularzustand, Notizen und geladene Projektdaten bleiben im Client.
- Der aktive Schritt kommt aus der URL. Er ist mit `aria-current="step"` markiert. Die Vor/Zurück-Links tragen `rel="prev"` bzw. `rel="next"` und zeigen „Step X of 7“.
- Browser-Zurück und -Vor wechseln die Schritte ebenfalls ohne Neuladen.
- Bei ungespeicherten Änderungen fragt das Studio vor dem Schrittwechsel nach. Der bestehende Speicher- und Konfliktschutz aus 032 (Versionen, 409 bei zwei Tabs) bleibt unverändert.

Dashboard-Schnellzugriff und Projektseite führen jetzt auf „Studio“ (`/studio/new-video`).

Gating der Schritte mit Begründung folgt in 070. Autosave und Versionsanzeige folgen in 071.

## Nachweis

`scripts/check-wizard-032.mjs` prüft in echtem Chromium:

- Ein Marker auf `window` überlebt alle sieben „Next“-Klicks, „Previous“, Sprünge in der Seitenleiste und Browser-Zurück. Es gibt also keine vollständige Neuladung.
- Auf Schritt 7 fehlt „Next“, auf Schritt 1 fehlt „Previous“.
- Ein unbekannter Schritt zeigt „Page not found“.
- `/wizard` leitet auf `/studio/new-video` weiter.
- Anonyme Aufrufe werden zum Login umgeleitet.
- Die bisherigen Prüfungen bleiben erhalten: Speichern, Schließen und Wiederöffnen, 409 bei zwei Tabs, Desktop und Mobil, keine Jobs und keine Freigaben.

`scripts/check-projects-031.mjs` öffnet das Studio über die Dashboard-Karte.
