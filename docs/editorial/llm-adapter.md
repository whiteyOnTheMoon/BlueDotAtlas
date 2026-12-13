# LLM-Adapter mit Promptversionierung (Roadmap 113)

Stand: 13.12.2026 · DEC-133 · Issue [#137](https://github.com/whiteyOnTheMoon/BlueDotAtlas/issues/137) · Code: `@bluedotatlas/providers/llm`, Tabelle `llm_generations` (Migration 0017), API `/api/v1/llm-generations`

Script Studio spricht nur mit der Schnittstelle `LlmAdapter`. Welches Modell läuft, ist Konfiguration. **Jede Generierung wird gespeichert, auch eine fehlgeschlagene oder abgelehnte.** Gespeichert werden Prompt-ID, Prompt-Version, Prompt-Hash, Eingabedaten mit Hash, Anbieter, angefragtes Modell, gemeldete Modellversion, Temperatur, Tokens (Eingabe, Ausgabe, Denken), geschätzte und tatsächliche Kosten, Dauer sowie die Fassung oder der Fehlercode.

## Bausteine

| Baustein | Aufgabe |
| --- | --- |
| `definePrompt({id, version, system, user, …})` | Prompt als Code mit ID und Version. Der Hash deckt den exakten Text und die Parameter ab: Eine stille Änderung ohne Versionssprung fällt auf. |
| `renderPrompt(prompt, input)` | Füllt `{{name}}`-Platzhalter. Fehlende Eingaben sind ein Fehler. Der Eingabe-Hash über kanonisches JSON ist unabhängig von der Schlüsselreihenfolge. |
| `geminiAdapter` | Offizieller REST-Endpunkt `generativelanguage.googleapis.com/v1beta/models/<modell>:generateContent`. Der Schlüssel steht nur im Header. Basis-URL nur offiziell oder ein lokaler Testserver. Denkanteile werden nicht als Text übernommen. |
| `fixtureAdapter` | Deterministisch, kostenlos, ohne Netz: für Tests und Probeläufe. |
| `runGeneration(...)` | Budgetprüfung, Aufruf mit Zeitlimit (Standard 60 s) und Wiederholung nur bei vorübergehenden Fehlern (Standard 1×, Back-off), dann Speicherung. |
| `llmGenerationStore(conn)` (db) | Speichert append-only und summiert die Kosten des laufenden UTC-Monats. |

## Fehler

Es gibt feste Codes. Ihre Texte enthalten nie Schlüssel, Prompt oder Antwort.

| Art | Codes | Wiederholt? |
| --- | --- | --- |
| Vorübergehend | `rate_limited`, `timeout`, `unreachable`, `upstream_error` | ja |
| Konfiguration | `disabled`, `not_configured` | nein |
| Anfrage und Antwort | `invalid_request`, `unauthorized`, `quota_exhausted`, `blocked_content`, `truncated`, `unexpected_response` | nein |
| Budget | `approval_required`, `budget_exceeded` | nein |

## Konfiguration und Kosten

Die Kosten folgen DEC-075 (Gemini bezahlt freigegeben) und der Budgetrichtlinie 016 (DEC-032).

- **Aus als Standard.** `BDA_LLM_PROVIDER=gemini` schaltet ein. `BDA_LLM_MODEL` ist austauschbar (Standard `gemini-2.5-flash`). `GEMINI_API_KEY` liegt nur serverseitig in der privaten Env-Datei.
- **Preise sind Pflichtkonfiguration:** `BDA_LLM_PRICE_INPUT_USD_PER_M` und `BDA_LLM_PRICE_OUTPUT_USD_PER_M` trägt der Betreiber von der offiziellen Preisseite ein. Ohne Preise erfolgt kein Aufruf, denn Richtlinie 016 verlangt: ohne verlässliche Kostengrenze blockieren. Die Preisseite war aus der Entwicklungs-Sandbox nicht erreichbar, deshalb steht hier bewusst kein Preis.
- **Kostenschätzung:**
  - Die Obergrenze je Aufruf setzt sich zusammen aus vollem Eingabetext (4 Zeichen pro Token), maximaler Ausgabe und Denkbudget.
  - 1 USD wird als 1 EUR gerechnet. Das ist konservativ, weil es überschätzt.
  - Die tatsächlichen Kosten kommen aus den gemeldeten Tokens. Denk-Tokens zählen als Ausgabe.
- **Freigabe ab 1 €:** Ein Auftrag mit einer Schätzung ab 1 € braucht `approvedMaxEur`, sonst `approval_required`.
- **Monatstopf:** Bereits verbuchte Kosten im laufenden Monat plus Schätzung dürfen `BDA_LLM_MONTHLY_CAP_EUR` nicht übersteigen, sonst `budget_exceeded`. Der Wert ist höchstens 25 € und kann nur gesenkt werden. TTS-Kosten aus demselben Topf sind darin noch nicht enthalten (M10). Bis dahin bleibt der Betrieb manuell beaufsichtigt.

## Rückverfolgbarkeit

- `script_versions.generation_id` verweist auf die Generierung. Versionen mit Herkunft `generated` oder `regenerated` **müssen** eine erfolgreiche Generierung desselben Projekts nennen (CHECK plus Dienstprüfung, sonst `409 generation_missing`).
- Admin-API, nur lesend:
  - `GET /api/v1/llm-generations?projectId=&limit=` liefert Liste und Monatssumme, ohne Ein- und Ausgabe.
  - `GET /api/v1/llm-generations/<id>` liefert die Generierung mit Eingabe und Ausgabe.

## Nachweise

- `packages/providers/tests/llm-113.test.mjs`: Gemini simuliert über einen lokalen Server, kein Netz, keine Kosten.
- `packages/db/tests/llm-generations-113.integration.test.ts`.
- `scripts/check-llm-113.mjs`: Produktions-Build, Fixture-Modell.

**Es wurde kein bezahlter Aufruf ausgeführt.** Der erste echte Gemini-Lauf erfolgt auf dem VPS nach Freigabe des Betreibers mit eingetragenen Preisen.
