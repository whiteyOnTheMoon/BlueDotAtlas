# 140 – Privater YouTube-Upload (Wizard Schritt 8)

**Roadmap:** 140 · **Issue:** [#164](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/164) · **Entscheidung:** DEC-189 · **Stand:** 26.12.2026

## Ablauf

1. **Verbinden:** Im Admin unter `/admin/youtube` einmal den YouTube-Kanal verbinden. Das ist ein OAuth-Login bei Google, abgesichert mit PKCE und einem State-Cookie, das 10 Minuten gilt.
2. **Hochladen:** In Schritt 8 nach „Approve package“ auf **„Upload to YouTube (private)“** klicken.
3. **Upload im Hintergrund:** Der Dienst `youtube-upload` lädt den Film als **privates** Video hoch, mit Titel, Beschreibung und Tags aus dem Paket. Kategorie ist Wissenschaft & Technik, Sprache Englisch, „nicht für Kinder“. Danach setzt er das Thumbnail. Das läuft auf dem Server weiter, auch wenn die Seite geschlossen ist.
4. **Fortschritt:** Schritt 8 zeigt Fortschritt in Prozent und MB. Am Ende erscheint der Link **„Open in YouTube Studio“**, dort stellst du das Video öffentlich.

## Regeln

- **Kein automatisches Hochladen:** Nur der Klick des Redakteurs startet einen Upload (Abnahme 140: Kein Renderjob führt von sich aus zu einer Veröffentlichung).
- **Nur freigegeben und aktuell:** Hochgeladen wird nur das **freigegebene** Paket, das den **neuesten** Render beschreibt. Ein Paket wird nicht zweimal hochgeladen; ein wartender Upload lässt sich abbrechen.
- **Immer privat:** `privacyStatus` ist immer `private`. BlueDotAtlas stellt nie etwas öffentlich.
- **Wiederholungen:** Vorübergehende Fehler (Netz, 5xx, 429) werden nach 1, 5, 15 und 60 Minuten wiederholt, höchstens fünf Versuche. Bei erreichtem Tageslimit wartet der Upload 6 Stunden. Der Upload setzt an der Stelle fort, die YouTube bestätigt hat.
- **Endgültige Fehler:** Widerrufene Verbindung oder eine Ablehnung durch YouTube beenden den Upload und nennen den Grund.
- **Thumbnail ist ein Hinweis, kein Blocker:** Eigene Thumbnails erlaubt YouTube nur für verifizierte Kanäle (Telefon). Lehnt YouTube das Thumbnail ab, ist das Video trotzdem hochgeladen, und Schritt 8 sagt, dass das Thumbnail in YouTube Studio nachgeladen werden muss.
- **Ungeprüftes API-Projekt:** YouTube sperrt Uploads über ein ungeprüftes API-Projekt dauerhaft auf privat, bis das Projekt das YouTube-API-Audit bestanden hat. Siehe [Deployment](../infra/deployment.md#youtube-upload-privat-140-dec-189).

## Daten

Migration `0042_youtube_upload_140`:

- **`youtube_connections`:** Kanal-ID und -Name sowie das verschlüsselte Refresh-Token (AES-256-GCM: Chiffrat, IV mit 12 Byte, Tag mit 16 Byte). Höchstens eine aktive Verbindung, erzwungen durch einen Unique-Index. Ein neuer Connect widerruft die alte Verbindung.
- **`youtube_uploads`:**
  - Inhalt: Paket, Verbindung, Status (`queued`, `uploading`, `uploaded`, `failed`, `cancelled`), Lease, Versuch, gesendete Bytes, Resumable-Session, YouTube-Video-ID, Thumbnail-Ergebnis, Hinweis, Fehler.
  - Pro Paket höchstens ein offener oder fertiger Upload.
  - Die Session-URL muss auf `https://www.googleapis.com/upload/youtube/v3/videos?` zeigen.

## API

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/v1/youtube` | eingerichtet?, fehlende Einstellungen (nur Namen), verbundener Kanal |
| POST | `/api/v1/youtube/connect` | Google-Zustimmungs-URL, setzt das State-Cookie |
| GET | `/api/v1/youtube/callback` | Rückkehr von Google: Token tauschen, Kanal lesen, verschlüsselt speichern |
| POST | `/api/v1/youtube/disconnect` | Verbindung beenden und Token bei Google widerrufen |
| GET | `/api/v1/projects/{id}/publish/upload` | Verbindung und letzter Upload des Projekts |
| POST | `/api/v1/projects/{id}/publish/upload` | `{packageVersion}` stellt den Upload in die Warteschlange (202); `{cancel: uploadId}` bricht einen wartenden ab |

Alle Routen verlangen eine Admin-Sitzung; Änderungen nur von derselben Herkunft.

## Tests

- **Core (`youtube-upload-140.test.mjs`):** Einstellungen ohne Werte im Ergebnis; Zustimmungs-URL mit Offline-Zugriff und PKCE; Video immer privat; Stückfolge; Fehlerklassen.
- **Integration (`apps/worker/tests/youtube-upload-140.integration.test.ts`)** gegen ein synthetisches Google ohne Internet:
  - Token-Verschlüsselung und Manipulationsschutz;
  - eine aktive Verbindung;
  - Warteschlangen-Regeln: nicht freigegeben, veraltet, nicht verbunden, doppelt;
  - Abbrechen;
  - Upload mit einem fehlgeschlagenen Stück und Fortsetzung in derselben Session; YouTube erhält genau den Film;
  - Video privat; Thumbnail abgelehnt ergibt einen Hinweis;
  - widerrufene Verbindung ergibt einen endgültigen Fehler;
  - CHECK-Regeln in der Datenbank.
