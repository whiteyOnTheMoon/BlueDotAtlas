# UI-Review: Responsivität, Tastatur, Kontraste (Roadmap 073)

Stand: 13.12.2026 · DEC-104 · Issue [#97](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/97)

Abnahme: Hauptfunktionen sind ohne Maus erreichbar, und kein Control ist unlesbar.

## Methode

Der Review ist automatisiert und läuft bei jedem PR, der Web, Core, DB oder diese Prüfung ändert. Workflow: `ui-review-073-check.yml`, Skript `scripts/check-ui-review-073.mjs`. Die Prüfung startet einen echten Next.js-Produktionsserver, nutzt Chrome und die synthetische CI-Datenbank.

1. **Nur Tastatur, Desktop 1440 × 900, dunkel.** Alle Aufgaben laufen mit Tab, Shift+Tab, Tippen und Enter, ohne Mausklick:
   - Anmelden.
   - Im Dashboard einen Entwurf anlegen.
   - Das Studio von der Projektseite öffnen.
   - Notizen tippen, bis Autosave bestätigt.
   - Mit „Next“ weiterschalten.
   - In der Seitenleiste zu Schritt 7 springen.
   - Über „Go to step 1“ in der Render-Checkliste zurückspringen.

   An **jedem** Fokus-Halt wird geprüft, ob ein sichtbarer Fokusrahmen da ist (Outline oder Box-Shadow).
2. **Layout.** Neun Kernansichten in drei Größen: 1440 dunkel, Tablet quer 1024 × 768 hell, Tablet hoch 768 × 1024 dunkel.
   - Ansichten: öffentliche Startseite, Login, Dashboard, Projektliste, Projektdetail, Studio Schritt 1, Studio Schritt 2 mit Quellenregister (seit 076), Studio Render-Checkliste, `/admin/sources` (Quellen-Health, seit 084), `/admin/ui-states`.
   - Bedingung: kein horizontales Scrollen.
3. **WCAG 2.1 A/AA mit axe-core 4.10.3.** Geprüft werden alle 30 Kombinationen (seit 084; vorher 27) aus Ansicht und Größe, darunter Kontrast, Labels, Namen von Buttons und Links, Landmarks und ARIA. Blockierend sind Verstöße der Stufen `serious` und `critical`.

Screenshots und `results.json` lädt die CI als Artefakt `bda-073-ui-review-qa` hoch.

## Ergebnis

| Prüfung | Ergebnis |
| --- | --- |
| Tastatur-Aufgaben | 7/7 ohne Maus |
| Fokus-Halte ohne sichtbaren Fokus | 0 |
| Horizontales Scrollen (30 Kombinationen) | 0 |
| axe-Verstöße serious/critical | 0 (vor der Korrektur 10, siehe unten) |
| axe-Verstöße moderate/minor | 0 |

### Gefunden und behoben

- **Kontrast der Akzentfarbe im hellen Modus.** Die Labels („Production workspace“, „Component library“ …) und die Schrittnummern waren in Glacier-Türkis #37D6C4 auf hellem Grund unter 4,5:1.
  - Laut Markentoken ist #37D6C4 im hellen Modus eine Flächenfarbe (`onAccent`), keine Textfarbe.
  - Neu ist das Token `--accent-text`: im dunklen Modus weiter #37D6C4, im hellen Modus die Markenfarbe `cryosphere` #087F74.
  - Auf der hellblau getönten Karte des gewählten Schritts lag auch #087F74 knapp darunter (4,35:1). Dort steht die Nummer deshalb in Textfarbe.
- **Gesperrte Buttons** (aus 071): Sie wirken nicht mehr wie aktive Buttons. Sie haben einen gestrichelten Rahmen, Text in `--muted` und volle Deckkraft. Damit bleiben sie lesbar, wirken aber nicht klickbar.

### Bewusst so belassen

- **Modale Dialoge.** Die Oberfläche hat keine eigenen Modals. Rückfragen nutzen den nativen Browser-Dialog (`confirm`), den der Browser bedienbar macht (Enter, Escape, Fokus). Nach 071 erscheinen sie nur noch, wenn das Speichern scheitert, oder vor dem bewussten Verwerfen.
- **Tabs.** Die Oberfläche hat keine Tab-Komponente. Die sieben Studio-Schritte sind eine nummerierte Linkliste mit `aria-current="step"` und funktionieren auch beim Navigieren mit dem Screenreader.
- **Gesperrte Buttons** sind über Tab nicht erreichbar (`disabled`). Ihre Begründung steht als Text daneben und ist über `aria-describedby` verknüpft. Sie ist deshalb ohne Fokus lesbar.
- **Admin auf dem Telefon.** Das Ziel ist Desktop, bedienbar auf dem Tablet. Die 375-px-Ansichten aus 031 und 032 bleiben zusätzlich ohne horizontales Scrollen geprüft.

## Weiterhin manuell

Dieser automatische Review ersetzt keine Prüfung mit einem echten Screenreader (VoiceOver oder NVDA). Sie ist Teil der Abnahme in 074 bzw. der Betreiberabnahme.
