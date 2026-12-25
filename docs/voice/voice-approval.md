# Vertonungsfreigabe und Timeline-Update (Roadmap 129)

**Status:** zur Abnahme · **Entscheidung:** DEC-149 · **Issue:** #153

Ein Take (126) wird erst durch eine ausdrückliche, versionierte Freigabe zur Narration des Films. Der Renderer bekommt Narration nur über diese Freigabe und nur, solange sie gültig ist.

## VoiceApproval

- Tabelle `voice_approvals` (Migration 0025):
  - Append-only (Trigger) und pro Projekt fortlaufend nummeriert (v1, v2, …). Jeder Eintrag erscheint zusätzlich als Audit-Ereignis `project.voice_approval`.
  - Ein Eintrag ist `approved` (dieser Take ist die Narration) oder `revoked` (Freigabe zurückgezogen). Der neueste Eintrag entscheidet.
  - Jede Entscheidung nennt die zuletzt gesehene Version (`expectedVersion`). Eine gleichzeitige andere Entscheidung führt zu 409 `approval_conflict` statt zu einer stillen Überlagerung.
- **Freigabe wird verweigert** (409 `voice_not_ready`, mit Liste in `details.blockers`), solange:

  | Blocker | Bedingung |
  | --- | --- |
  | `take_not_finished` | der Take ist nicht fertig |
  | `script_not_approved` | die aktuelle Skriptfassung ist nicht freigegeben |
  | `script_changed` | der Take spricht eine andere als die aktuelle Skriptfassung |
  | `voice_recheck` | die Sprecharbeit ist zur Nachprüfung markiert (120) |

  Hinweise ohne Sperre (`candidate.notes`): `audio_qa_missing`, `audio_qa_issues` (Audio-QA 127, seit DEC-186) und `subtitle_issues` (Untertitel 128, seit DEC-178). Wer freigibt, hört den Take an und entscheidet selbst; Klicks einzeln zu bestätigen ist optional.
- Mit der Freigabe werden gespeichert:
  - die Timing-Version und ein SHA-256 des Timings (128);
  - die Gesamtdauer;
  - die Szenen-Timeline (Start und Ende je Szene).

## TimelineUpdate

Bei jeder Freigabe wird die neue Szenen-Timeline mit der zuletzt freigegebenen verglichen, auch wenn diese inzwischen ungültig oder widerrufen ist, denn die Bilder sind auf ihre Längen geschnitten:

- **changed:** Die Szenendauer weicht um mehr als 0,25 s ab, zum Beispiel durch eine neue Stimme, ein anderes Tempo oder neuen Text.
- **new / removed:** Die Szene ist neu oder entfallen.
- **unchanged:** Die Szene ist gleich lang und hat sich nur verschoben (`shift`). Ihre Timecodes werden aktualisiert, die Bilder müssen nicht nachgeprüft werden.

`recheckSections` listet die Szenen, deren abhängige Bilder (Shot-Längen, Animationen) erneut geprüft werden müssen. Die erste Freigabe hat nichts nachzuprüfen. Das Studio zeigt die Änderungen als „Scene durations changed: check the visuals of these scenes“.

## Gültigkeit und Renderer

`voiceApprovalState` liefert `current`, `stale` oder `none`:

| Zustand | Bedeutung |
| --- | --- |
| `none` | Es gibt keine Freigabe, oder der neueste Eintrag ist ein Widerruf. |
| `stale` | Die Freigabe besteht, gilt aber nicht mehr (siehe unten). |
| `current` | Die Freigabe gilt. |

Eine Freigabe wird `stale`, wenn:

- sich das Skript seit der Freigabe geändert hat;
- die aktuelle Fassung nicht freigegeben ist;
- die Sprecharbeit des Takes auf „recheck“ steht.

**Der Renderer liest Narration nur über `approvedNarration` (DB) bzw. `GET /api/v1/projects/<id>/voice/approved-narration`.**

- Geliefert werden: die Freigabe (Version, Take, Skriptfassung, Timing-Hash, TimelineUpdate), die Stimm-Einstellungen, die URL des montierten Take-Audios mit den QA-Verstärkungen je Segment, die Untertitel-URLs und das Timing.
- Ohne gültige Freigabe antwortet die Route mit 409 `no_approved_narration` und nennt die Gründe.
- Ein neuerer, nicht freigegebener Take wird ignoriert.
- Weicht das neu berechnete Timing vom freigegebenen Hash ab, antwortet die Route mit 409 `timing_changed`; die Narration muss dann neu freigegeben werden.

Studio-Schritt 7 zeigt „Narration for render“ mit der verwendeten Freigabe oder den Gründen, warum es keine gibt.

## API

| Route | Zweck |
| --- | --- |
| `GET …/voice/approval` | Zustand, Verlauf und der neueste Take als Kandidat mit seinen Blockern |
| `POST …/voice/approval` | Freigabe oder Widerruf. Body: `{ takeId, decision: 'approved' \| 'revoked', expectedVersion, note? }` |
| `GET …/voice/approved-narration` | Eingabe für den Renderer |

Antworten bei Fehlern:

- Unbekannte Felder oder Query-Parameter → 400.
- Fremder Take → 404.
- Erneute Freigabe des bereits gültigen Takes → 409 `already_approved`.
- Widerruf eines nicht freigegebenen Takes → 409 `not_approved`.
- Andere Methoden → 405. Ohne Anmeldung → 401.

## Nachweis

- `packages/core/tests/voice-approval-129.test.mjs` prüft:
  - alle Blocker;
  - die erste Timeline;
  - geänderte Länge gegenüber bloßer Verschiebung (Toleranz);
  - neue und entfallene Szenen.
- `packages/db/tests/voice-approval-129.integration.test.ts` prüft:
  - Versionierung und Konflikt;
  - `stale` ohne Skriptfreigabe;
  - Widerruf → `none`;
  - Audit, append-only und CHECK.
- `scripts/check-voice-approval-129.mjs` (Produktionsbuild, lokaler Gemini-Ersatz):
  - Ein Take mit übersteuertem Segment ist gesperrt (Button deaktiviert, API 409). Ohne Freigabe antwortet die Render-Eingabe mit 409, Schritt 7 zeigt „No approved narration“.
  - Der korrigierte Take wird im Studio freigegeben (v1). Die Render-Eingabe nennt genau diesen Take; Schritt 7 zeigt ihn.
  - Ein neuerer Take mit Charon wird ignoriert, bis er freigegeben ist (v2). Danach sind alle 6 Szenen länger und zur Nachprüfung markiert, und die Render-Eingabe wechselt auf den neuen Take.
  - **Abnahme:** Nach einer Skriptänderung ist die Freigabe `stale` und die Render-Eingabe antwortet mit 409. Nach dem Widerruf (v3) bleibt es bei 409. Der Verlauf enthält v1–v3.
  - 1280/390 px, axe 0; die Guards greifen.

## Grenzen

- Es gibt noch keinen Projekt-Renderer (M11/M12). Der 046-Pilot rendert aus festen Pilotdaten. Der künftige Projekt-Render muss `approvedNarration` verwenden; andere Narrationsquellen sind nicht vorgesehen.
- Die Markierung „Szenendauer nachprüfen“ ist ein Hinweis an die Bild- und Schnittarbeit; eine eigene Quittierung folgt mit der Medienzuordnung.
- Die Freigabe ersetzt nicht das Abhören. Es wurde kein echter TTS-Aufruf gemacht.
