# Gemini TTS für den Hurrikanfilm (optionales Upgrade)

**BlueDotAtlas · Roadmap 063 ([Issue #87](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/87)) · DEC-070 · Stand 06.12.2026**

Die Demos laufen kostenlos mit der lokalen Stimme Kokoro `af_heart` (DEC-070/071). Diese Anleitung bereitet den späteren Wechsel auf eine **menschlichere Gemini-Stimme** vor. Gemini-Varianten, die Geld kosten, werden erst nach einer ausdrücklichen Kostenfreigabe genutzt.

## Kosten

- **Free Tier:** Laut Google ist das Modell `gemini-2.5-flash-preview-tts` im kostenlosen Kontingent enthalten ([Modellseite](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash-preview-tts)). Die Tages- und Minutenlimits sind dort nicht beziffert. Im Forum gibt es aktuelle Berichte über 403-Fehler im Free Tier. Der kostenlose Test ist also möglich, aber nicht garantiert.
- **Bezahlt:** ca. 10 USD pro 1 Mio. Audio-Tokens bei 25 Tokens pro Sekunde (Stand 04.12.2026, vor einer Nutzung erneut prüfen). Kosten nach `--plan`:

| Schritt | Anfragen | Audio | geschätzt bezahlt |
| --- | --- | --- | --- |
| `--voices` (6 Stimmproben) | 6 | ≈ 48 s | ≈ 0,01 USD |
| `--sample` (Kapitel 1) | 15 | ≈ 56 s | ≈ 0,01 USD |
| `--all` (ganzer Film) | 102 | ≈ 7 min | ≈ 0,11 USD |

Jede Aufnahme wird zwischengespeichert. Wiederholungen und Abbrüche kosten deshalb nichts doppelt, und ein Anfragelimit (`BDA_GEMINI_MAX_REQUESTS`, Standard 120) bremst Ausreißer.

## Einmalige Einrichtung durch den Betreiber

1. Im eigenen Browser einen **kostenlosen API-Key** in [Google AI Studio](https://aistudio.google.com/apikey) erstellen.
2. Auf dem VPS **selbst** die Schlüsseldatei anlegen, nicht über Claude:
   ```bash
   mkdir -p -m 700 ~/www/blueDotAtlas/.private-046/secrets
   ```
   ```bash
   nano ~/www/blueDotAtlas/.private-046/secrets/.env.gemini
   ```
   Inhalt, eine Zeile: `GEMINI_API_KEY=dein-key`. Speichern, dann:
   ```bash
   chmod 600 ~/www/blueDotAtlas/.private-046/secrets/.env.gemini
   ```

Die Datei liegt im git- und docker-ignorierten `.private-046/`. Wegen ihres Namens `.env…` darf der VPS-Claude sie laut den Projekteinstellungen nicht lesen. Die Skripte geben sie nur per `--env-file` an den Abruf-Container weiter und zeigen den Key nie an.

## Ablauf (jeder Schritt mit Freigabe)

1. `bash scripts/run-gemini-063.sh --plan`: Anfragen und Kosten, ohne Netz und ohne Key.
2. `BDA_GEMINI_FETCH=TRUE bash scripts/run-gemini-063.sh --voices`: sechs Stimmproben (Kore, Charon, Aoede, Orus, Puck, Iapetus).
3. `bash scripts/run-gemini-063.sh --export`: WAV-Dateien nach `.private-046/gemini-samples/` zum Herunterladen und Anhören.
4. Stimme wählen, dann `BDA_GEMINI_VOICE=<Name> BDA_GEMINI_FETCH=TRUE bash scripts/run-gemini-063.sh --sample` und erneut `--export`: Kapitel 1 in dieser Stimme.
5. Passt es: `BDA_GEMINI_VOICE=<Name> BDA_GEMINI_FETCH=TRUE bash scripts/run-gemini-063.sh --all`.
6. Sprachspur offline aus dem Zwischenspeicher bauen: `BDA_FILM_063_VARIANT=v2g BDA_GEMINI_VOICE=<Name> BDA_FILM_063_TTS_PRIVATE=TRUE bash scripts/run-film-063.sh --tts`. Gleiches Skript V2 und gleiche Pausen wie V2, plus eigene Musik.
7. **Die Timing-Datei** (`.private-046/film-063v2g-tts-01/film-063-narration-timing.json`, nur Zahlen und Text, keine Medien) an Claude geben. Gemini spricht anders lang als Kokoro, deshalb baut Claude daraus Szenendokument und Quellenprüfung für `v2g` neu und legt sie per PR vor.
8. Danach den Film rendern: `BDA_FILM_063_VARIANT=v2g BDA_FILM_063_PRIVATE=TRUE bash scripts/run-film-063.sh --film`.

**Isolation:**
- Nur der Abruf (Schritte 2, 4 und 5) hat Netz, und zwar zur Gemini-API. Auch dieser Container ist schreibgeschützt, hat keine Capabilities und ist auf 256 MiB begrenzt.
- Zusammenbau der Sprachspur und Render laufen wie bisher **ohne Netz**.

## Hinweise

- Gesendet wird nur der öffentliche Sprechtext aus Skript V2, mit einer Stilanweisung („warm, engaging documentary narrator …“, änderbar über `BDA_GEMINI_STYLE`).
- **Vor jeder Veröffentlichung** prüfen wir die Nutzungsbedingungen von Google für erzeugte Stimmen und halten das Ergebnis im Decision-Log fest.
- Das API-Format ist im Wandel (neue Modellnamen, Feldnamen). Das Modell lässt sich über `BDA_GEMINI_TTS_MODEL` umstellen. Kommen keine Audiodaten zurück, wird die Anfrage wiederholt und dann umformuliert (siehe [Antworten ohne Ton](#antworten-ohne-ton-finishreason-other-07122026)).
- **Nachweis ohne echten Key:** Ein simulierter Gemini-Server im Test (`check-film-063.test.mjs`) prüft Abruf, Zwischenspeicher, Anfragelimit, Export und dass der Key nie ausgegeben wird. In der Sandbox wurde zusätzlich eine komplette `v2g`-Sprachspur aus dem Zwischenspeicher gebaut.

## Antworten ohne Ton (finishReason OTHER, 07.12.2026)

Beim ersten bezahlten `--all`-Lauf lieferte Gemini für den Satz „Only Hurricane Patricia, in 2015, went lower.“ zweimal eine Antwort ohne Ton. Der Abruf brach dort ab, die Clips 60–102 fehlten. Seitdem gilt:

- Eine Antwort ohne Ton wird bis zu dreimal wiederholt, mit wachsender Pause (`BDA_GEMINI_RETRY_SECONDS`, `BDA_GEMINI_NO_AUDIO_TRIES`).
- Danach wird derselbe Satz mit **ausgeschriebenen Jahreszahlen** angefragt („in twenty fifteen“). Gesprochen ist das derselbe Text. Der Clip gehört weiter zum unveränderten Skriptsatz, der Cache-Schlüssel bleibt gleich, die Metadaten vermerken `spokenAs`.
- Klappt auch das nicht, wird der Satz gemeldet und **übersprungen**; alle anderen Sätze werden trotzdem geholt. Der Lauf endet dann mit Fehler und listet die fehlenden Sätze. Ein erneuter Lauf holt nur diese.

**Netzwerk-Zeitüberschreitung (10.12.2026, neuer VPS):** Lauf 02 brach bei 99/102 mit `TimeoutError: The read operation timed out` ab. Zeitüberschreitungen und abgebrochene Verbindungen werden jetzt wie HTTP 429/500/503 bis zu viermal mit wachsender Pause wiederholt (`063 GEMINI NETWORK RETRY n/4`). Erst danach endet der Lauf mit Fehler; der Zwischenspeicher bleibt erhalten. Die Wartezeit pro Anfrage ist über `BDA_GEMINI_TIMEOUT_SECONDS` einstellbar (Standard 120 s).

