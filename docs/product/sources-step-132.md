# 132 – News Sources als globale Einstellung je Produktion

**Issue:** #156 · **Entscheidung:** DEC-163 · **Status:** zur Abnahme

## Zweck

Quellen werden einmal eingerichtet und dienen jedem Video. Eine neue Produktion braucht keine Neueinrichtung. Nur bewusste Konfigurationsänderungen gelten global, und der Quellenstand, auf dem ein Topic beruht, bleibt mit dem Topic-Snapshot festgehalten.

## Schritt 2 je Video

Oben in Schritt 2 steht „Sources for this video“:

- Zahl der aktiven Quellen im gemeinsamen Register mit dem Hinweis „nothing to set up for this video“.
- Vor der Topic-Auswahl: Die aktiven Quellen werden zusammen mit dem Topic-Snapshot festgehalten.
- Nach der Auswahl: „Fixed with topic snapshot vN“ mit den Quellen dieses Stands.
- Ändert sich das Register danach, listet Schritt 2 die Unterschiede:
  - aktiviert oder hinzugefügt;
  - deaktiviert oder entfernt;
  - Konfiguration geändert.

  Der Snapshot behält seine Quellen; die Änderungen gelten erst für den nächsten Snapshot („Accept updates“ in Schritt 3).
- Snapshots von vor 132 werden als „noch nicht erfasst“ angezeigt.

Darunter steht wie bisher das gemeinsame Register (076), in dem Quellen hinzugefügt, bearbeitet, aktiviert und deaktiviert werden. Die Ansicht oben folgt jeder Änderung ohne Reload.

## Revisionen der Quellen

- Ein Trigger auf `news_sources` schreibt jede Konfigurationsänderung als Revision in `news_source_revisions`: Name, Art, Adresse, Schlüsselreferenz (nur der Name), aktiv, Abrufintervall, Nutzungsbedingungen, gelöscht.
- Das gilt für jeden Codepfad, auch für direktes SQL.
- Abrufstatus (ETag, Lease, Fehlerzähler, letzter Erfolg, nächster Abruf) ist keine Konfiguration und erzeugt keine Revision.
- Revisionen sind append-only. Die Migration legt für vorhandene Quellen Revision 1 an.

## Eingefrorener Quellenstand

- Beim Einfrieren eines Topic-Snapshots (095) hält dieselbe Transaktion den aktiven Registerstand in `topic_snapshot_sources` fest: je Quelle Revision, Name, Art und Adresse, dazu ein SHA-256 über den Stand.
- Eingefrorene Stände sind append-only.
- Der Inhalt des Topic-Snapshots selbst (Meldungen, Aussagen) und sein Hash bleiben unverändert.

## API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/projects/<id>/sources` | Live-Register mit Hash, eingefrorener Stand des letzten Snapshots, Unterschiede, Verlauf |

Das Register selbst wird weiter über `/api/v1/sources` (076) geändert.

## Prüfung

- **Core:** `source-register-132` (stabile Reihenfolge, Unterschiede mit Revisionen).
- **DB:** `source-register-132` (Revisionen bei Konfiguration, keine bei Abrufstatus, auch bei direktem SQL; Einfrieren; Unterschiede nach Änderungen; Löschen; append-only).
- **E2E:** `scripts/check-source-register-132.mjs` in Chrome: erstes Video friert zwei Quellen ein, Deaktivieren im Register erscheint als Unterschied, ein zweites Video braucht keine Einrichtung und friert den neuen Stand ein, Eingabeprüfung, axe ohne schwere Verstöße.

## Grenzen

- Revisionen sagen, was sich geändert hat, nicht wer (es gibt einen Admin, 025).
- Quellen mit Revisionen lassen sich nicht mehr hart löschen. Das Produkt löscht ohnehin nur weich (075); der 075-Test räumt deshalb ebenfalls weich auf.
- Auf dem VPS braucht es Migration `0036_source_register_132`.
