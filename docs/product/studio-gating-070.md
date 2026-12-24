# 070 – Schrittsperren und transparente Voraussetzungen

> **Abgelöst (24.12.2026, DEC-181, Roadmap 159):** Die Oberfläche dieses Abschnitts (Notizfeld, Autosave-Anzeige, Versionen, Gate-Badges, „Before render“, Render-Checkliste) ist entfernt. Der Weg zum Film ist der [geführte Wizard](../product/guided-wizard-159.md), die Prüfung vor dem Render ist der Preflight aus 136. Der Text bleibt als Verlauf.


Stand: 13.12.2026 · DEC-101 · Issue [#94](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/94)

## Ziel

Vor dem Render sieht der Nutzer genau, was noch fehlt. Entwürfe bleiben dabei in jedem Schritt erreichbar und bearbeitbar. Das Gating versteckt oder sperrt keinen Schritt, es sperrt nur Freigabe-Aktionen und nennt immer den Grund.

## Regeln (rein, in `packages/core/src/gating.ts`)

**Mindesteingabe je Schritt:**

| Nr. | Schritt | Was fehlt, wenn leer |
| --- | --- | --- |
| 1 | New Video | Thema in der ersten Zeile des Briefings (mind. 3 Zeichen) |
| 2 | News Sources | mindestens ein Quellenlink `https://…` (ein bloßer Domainname reicht nicht) |
| 3 | Discover Topics | gewähltes Thema bzw. Blickwinkel |
| 4 | Media Library | geplante Medien bzw. Clips |
| 5 | Script Studio | Skriptentwurf |
| 6 | Voice Studio | Stimmrichtung |
| 7 | Video Production | Produktionsnotizen |

**Render-Checkliste (`renderBlockers`).** Die Gründe erscheinen in Studio-Reihenfolge:

1. Das Projekt ist archiviert.
2. Fehlende Eingaben je Schritt.
3. Schritte, die noch nicht zur redaktionellen Prüfung eingereicht sind.
4. Medien mit Rechtsstatus `blocked` oder `rejected`.
5. Medien ohne Rechteprüfung (`unreviewed`).
6. Fehlende Freigaben `script`, `rights` und `render` der aktuellen Version.

Jeder Grund verweist auf den Schritt, der ihn löst.

**„Submit for editorial review“ (`submitBlockers`).** Der Button ist gesperrt und nennt den Grund, wenn einer dieser Fälle zutrifft:

- Das Projekt ist schreibgeschützt.
- Der Schritt ist bereits eingereicht.
- Es gibt noch keine Notizen.
- Es gibt einen Speicherfehler.
- Änderungen sind noch nicht gespeichert.

## Oberfläche

- **Seitenleiste:** Jeder Schritt zeigt „Missing input“, „Input complete“ oder „Submitted“. Alle sieben Links bleiben klickbar.
- **Schritt-Editor:** Der Kasten „Missing input for this step“ bzw. „Required input complete“ reagiert live auf die Eingabe. Unter dem gesperrten Einreichen-Button steht die Begründung, verknüpft über `aria-describedby`.
- **Kopfzeile:** „Before render: N items are still missing.“ mit Link zur Checkliste.
- **Schritt 7, „Render checklist“:** Der Button „Start render“ bleibt gesperrt. Darunter steht die nummerierte Liste aller Gründe, jeweils mit „Go to step N“ als Client-Link ohne Neuladen.
- Sind alle Voraussetzungen erfüllt, sagt die Liste ehrlich, dass der Render aus dem Studio noch nicht angebunden ist. Das Studio startet weiterhin **keinen** Render.

## Daten

`GET /api/v1/projects/:id/wizard` liefert zusätzlich `readiness` für die aktuelle Version:

```json
{
  "approvals": [{ "scope": "script", "status": "approved" }],
  "artifacts": { "unreviewed": 2, "blocked": 1 }
}
```

Die Antwort enthält nur Scope und Status sowie Zählungen. Entscheidungsnotizen, Speicherorte und Quell-URLs der Medien sind nicht enthalten. Gelöschte Zeilen zählen nicht. Es gibt keine Migration.

## Nachweis

- Unit-Tests: `packages/core/tests/gating-070.test.mjs`. Sie prüfen die Eingaberegeln, die Gründe der Buttons, die Reihenfolge der Checkliste und eine vollständig vorbereitete Version ohne Sperrgrund.
- DB-Integrationstest: `packages/db/tests/gating-070.integration.test.ts`. Er prüft die Zählung je Rechtsstatus, dass gelöschte Zeilen und Notizen bzw. URLs nicht enthalten sind, und die Kombination mit `renderBlockers`.
- Chromium-Test `scripts/check-wizard-032.mjs`:
  - Im frischen Projekt (Schritt 7 per API eingereicht) zeigt die Seitenleiste 6 × „Missing input“.
  - Die Checkliste nennt 15 Gründe: 6 Eingaben, 6 Einreichungen und 3 Freigaben.
  - „Start render“ und „Submit“ sind gesperrt, jeweils mit Begründung.
  - „Go to step 1“ wechselt ohne Neuladen.
  - Nach dem Speichern sinkt der Zähler auf 14. Ein Schritt-2-Entwurf ohne Link wird gespeichert, bleibt aber als fehlend markiert.
