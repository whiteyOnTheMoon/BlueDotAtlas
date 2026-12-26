# 141 – Veröffentlichungspaket (Wizard Schritt 8)

**Roadmap:** 141 · **Issue:** [#165](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/165) · **Entscheidung:** DEC-188 · **Stand:** 26.12.2026

Schritt 8 bereitet den YouTube-Upload vor. Er selbst lädt nichts hoch und veröffentlicht nichts. Den privaten Upload startet danach ein eigener Klick ([140](youtube-upload-140.md)).

## Was der Wizard vorschlägt

Alles stammt aus dem neuesten fertigen Studio-Render (137) und aus dem, was dieser Film tatsächlich enthält. Nichts wird erfunden.

| Teil | Quelle |
| --- | --- |
| Titel | Titel des Skripts (≤ 100 Zeichen, ohne `<` und `>`) |
| Zusammenfassung | die ersten Sätze des Einstiegs (≤ 420 Zeichen) |
| Kapitel | ein Kapitel pro Skriptabschnitt zur Startzeit seiner ersten Szene im gerenderten Szenenplan. Das erste steht auf 0:00; Kapitel unter 10 s werden zusammengelegt. YouTube zeigt sie ab drei Kapiteln. |
| Quellen | die Quellen der Fakten, die das Skript zitiert (Research-Snapshot des Skripts), ohne Dubletten, höchstens 15 |
| Bildnachweise | jedes Medium, das der Film zeigt, mit Credit und Lizenz aus den Projektrechten (106) und Link zum Original, höchstens 20 |
| Tags | Orte, Kategorie, Titel und Titelwörter, dazu „BlueDotAtlas“, „documentary“ und „earth science“ (≤ 500 Zeichen nach YouTube-Zählung) |
| Affiliate-Links | später; der Redakteur setzt sie ans Ende der Beschreibung |

Die Beschreibung setzt sich daraus zusammen: Zusammenfassung, Kapitel, Quellen, Bildnachweise, Affiliate-Block und der Abschluss „Made with BlueDotAtlas — The Planet Has a Story.“

## Thumbnail

- **Layout:** die eine freigegebene Vorlage (`assets/brand/thumbnails/template.svg`, DEC-017). Ein Bild des Films füllt die Fläche, links liegt eine dunkle Abdunklung. Oben links steht das freigegebene Logo, links der Titel in Space Grotesk 700 in Großbuchstaben, höchstens vier Zeilen, die vorletzte Zeile türkisblau. Dazu kommen ein türkiser Unterstrich und ein türkiser Rahmen.
- **Entstehung:** im Browser aus einem von drei Standbildern des Films (bei 18 %, 42 % und 66 %). Ergebnis ist ein JPEG mit 1280×720 Pixeln, höchstens 2 MB. Ein Klick auf ein anderes Standbild oder eine Titeländerung zeichnet es neu.
- **Speicherung:** am Render, in der Tabelle `publish_thumbnails`.
- **Ausweichlösung:** Kann der Browser den Film nicht dekodieren (z. B. Chromium ohne H.264 in der CI), nimmt das Thumbnail den Marken-Hintergrund der Vorlage und sagt das dazu.
- **Schrift:** Space Grotesk 700 wird selbst gehostet (`@fontsource/space-grotesk`, SIL OFL 1.1), ohne Abruf bei Google.

## Freigabe

- **„Approve package“** speichert Titel, Beschreibung, Tags und Thumbnail als neue Version mit dem Status `approved`.
- **Speicherung:** Jede Änderung ist eine neue Version (Tabelle `publish_packages`, append-only, Versionsprüfung gegen gleichzeitige Änderungen). Ein neuerer Render braucht ein neues Paket.
- **Blocker und Hinweise:** Sperren können nur die harten YouTube-Grenzen, denn YouTube würde den Upload sonst ablehnen. Das sind: Titel leer oder über 100 Zeichen, Beschreibung über 5000 Bytes, Tags über 500 Zeichen, `<` oder `>`. Alles andere ist ein Hinweis, zum Beispiel weniger als drei Kapitel.

## API

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/v1/projects/{id}/publish` | Render, Vorschlag, gespeicherte Version, Grenzen |
| POST | `/api/v1/projects/{id}/publish` | `{title, description, tags, thumbnailId?, approve?, expectedVersion}`: neue Version (201) |
| POST | `/api/v1/projects/{id}/publish/thumbnail` | JPEG 1280×720 als Body (`image/jpeg`, ≤ 2 MB), 201 `{id, url}` |
| GET | `/api/v1/projects/{id}/publish/thumbnail/{thumbId}` | das JPEG |

**Schutz:** nur mit Admin-Sitzung; Änderungen nur von derselben Herkunft. Andere Methoden antworten mit 405.

## Tests

- **Core (`publish-package-141.test.mjs`):** nur zitierte Quellen und gezeigte Medien; Kapitelregeln; Beschreibung ohne spitze Klammern und innerhalb der Grenzen; Tag-Grenze; harte Grenzen.
- **Datenbank (`publish-package-141.integration.test.ts`):** Versionen und Konflikt; Freigabe nur mit Thumbnail; Thumbnail-Prüfung (JPEG, 1280×720, Render des Projekts); CHECK-Regeln in der Datenbank.
- **Volltest 139, Schritt 8:**
  - Vorschlag aus dem echten Render, Thumbnail aus dem Film, eine Freigabe;
  - JPEG mit 1280×720 laut ffprobe;
  - Wächter 400/409/401/405;
  - 390 px ohne horizontales Scrollen.
