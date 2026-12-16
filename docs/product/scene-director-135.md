# 135 – Scene Director nach Skript und Stimme

**Issue:** #159 · **Entscheidung:** DEC-166 · **Status:** zur Abnahme

## Zweck

Nach der Skriptfreigabe (120) und der Stimmfreigabe (129) wird jede Szene final geplant. Jede Szene besitzt Zeit, Visual, Beleg und Medium oder Animation. Was fehlt, wird benannt und nie still ersetzt.

## Eingaben

| Eingabe | Herkunft | Bedingung |
| --- | --- | --- |
| Szenen, Visual-/Animation-Intents, Claims | freigegebene Skriptfassung (112, 116, 120) | ohne Freigabe: 409 `script_not_approved` |
| Zeit je Szene | freigegebene Narration und ihr Timing (128, 129) | nur solange der Timing-Hash der Freigabe entspricht |
| zugewiesene Medien | Medienauswahl dieser Skriptfassung (110) | |
| Rechte | effektive Projektrechte (106) | nur `approved` wird verwendet |
| Fallbacks | dokumentierte Abdeckungs-Fallbacks (109) | nur aktuelle, nicht veraltete |

## Regeln je Szene

1. **Zeit:** Start und Ende des Segments auf der freigegebenen Narration. Ohne Freigabe hat keine Szene Zeit.
2. **Visual:** der Visual-Intent des Skripts.
3. **Beleg:** die Claims des Segments. Das Fazit darf ohne neuen Beleg auskommen.
4. **Medium:**
   - Karte, Diagramm, Chart, Zeitleiste, Texttafel und Marke baut der Renderer: Animation (Intent oder Standard, z. B. `diagram_build`).
   - sonst zugewiesene Projektmedien mit geklärten Projektrechten;
   - sonst ein dokumentierter Fallback „generated graphic“: Animation `ken_burns`;
   - sonst Lücke `rights_not_cleared` (Medien zugewiesen, Rechte offen) oder `no_medium`.

Nicht bestätigte Auswahl und ausgelassene Medien ohne Rechte erscheinen als Warnung. Ein Plan ist nur bereit, wenn eine freigegebene Narration vorliegt und keine Szene eine Lücke hat.

## Speichern und Versionen

- `GET /api/v1/projects/<id>/scene-plan` zeigt den Plan, wie er jetzt gebaut würde, die letzte gespeicherte Version und ob beide gleich sind.
- `POST … {}` speichert ihn als nächste Version in `scene_plans` (append-only per Trigger, Audit `project.scene_plan`). Ein unveränderter Plan erzeugt keine Version (200). Ein Plan einer älteren Skriptfassung wird mit 409 `scene_plan_stale` abgewiesen. Ab Review ist Speichern gesperrt (409 `media_locked`).

## Oberfläche

Studio-Schritt 7 zeigt unter „Narration for render“ das Panel **Scene plan**: je Szene Zeit, Visual, Belege, Medium und Lücken, oben die Zusammenfassung und den Speicherstand, darunter „Save scene plan“. Unter 640 px werden die Zeilen als Karten gestapelt.

## Prüfung

- Kern: `packages/core/tests/scene-director-135.test.mjs`
- Datenbank: `packages/db/tests/scene-plan-135.integration.test.ts`
- E2E: `scripts/check-scene-director-135.mjs`. Lokale Gemini-Stand-ins, kein Netz und keine Kosten. Der Test geht von „kein Skript“ über „keine Zeit“ und „Lücke ohne Medium“ zum fertigen Plan, speichert in der Oberfläche und prüft Wächter, Layout bei 1280/390 px und axe.

## Grenzen

Der Renderer liest den Szenenplan erst mit 136/137. Auf dem VPS braucht es Migration `0038_scene_plans_135`.
