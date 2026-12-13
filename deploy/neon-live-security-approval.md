# ZERO AI STUDIO · Freigabe und Rückfall für eingeschränkte Neon-Logins

Für den aktuellen Preview-Kandidaten gilt ergänzend die [konkrete Vorprüfung und Freigabe](neon-preview-activation-20261213.md).

Der Ablauf der alten Render-Datenbank ist am **20. Dezember 2026 um 04:40:24 Uhr MEZ**. Die gespeicherten Anschlüsse beider Dienste sind bereits Neon-Ziele. Laufende Sitzungen konnten den Webdiensten noch nicht eindeutig zugeordnet werden. Die verschlüsselte Sicherung mit historischem Integritätsbeleg ist `ZERO_NEON_FINAL_20261211_160509.age`. Sie bleibt ein historischer Wiederherstellungspunkt. Der unverifizierte Render-Audit-Head wird bei diesem Wechsel weder übernommen noch verändert.

| Dienst | Ziel | App-Login für die Freigabe |
|---|---|---|
| Preview | Bestätigter direkter Neon-Recovery-Host mit `zero_preview_recovery` | `zero_preview_app` |
| Hauptstudio | Bestätigter Neon-Produktionshost mit `neondb` | `zero_main_app` |

## Freigabe 1 · Rollen und Datenbankschutz

1. Preview zuerst. Den direkten TLS-Host unabhängig von der Datenbankbezeichnung verifizieren. Zielidentität, aktuelle Revision und den bestehenden Datenbestand privat festhalten. Die exakten ACLs inklusive wirkender PUBLIC-Rechte, Besitzer, Policy-Definitionen und Datenbankzugriffe sichern. Das Migrationskonto bleibt vom App-Login getrennt.
2. Vorhandenes Schema und Migrationsprüfsummen mit dem Kandidaten abgleichen. Der bisherige Hauptstudio-Stand enthält weniger Laufzeittabellen. Fehlende Schemaänderungen erhalten eine eigene Freigabe. Bei unbekannten Eigentümern oder abweichender Revision abbrechen. Keine gelöschten Projekte oder Medien aus historischen Kopien in den Aktivbestand einfügen.
3. Nach Freigabe `neon-owner-isolation.sql` mit bestätigten Sitzungsparametern `zero.deploy_database` und `zero.deploy_app_role` unter dem Migrationskonto ausführen. Die ursprüngliche Startlogik erhält noch keine neuen Anmeldedaten. Das Skript bereitet eine Rolle mit `NOLOGIN` vor, erzwingt RLS für den vorhandenen Admin-Bestand, Projektvideos, App-ZIPs, Löschmarker und Piper-Ergebnisse und begrenzt die Verfügungsrechte auf die benannten Tabellen. Falls ein separater Nutzerzustand vorhanden ist, schützt RLS auch diesen. Die Bindung verwendet `SESSION_USER`. Projekt- und Figurenfelder mit explizit abweichendem Eigentümer werden abgewiesen.
4. Vor jeder Freigabe des Logins explizite Rechte der weiter benötigten Nutzer erhalten und die vererbten PUBLIC-Rechte für die betroffenen Datenbanken überprüfen. Fremde verbindbare Datenbanken müssen beim vorgesehenen App-Login `CONNECT=false` ergeben. Auf dem Ziel darf kein `TEMPORARY` oder Schema-`CREATE` wirksam sein. Kein Entzug auf anderen Datenbanken ohne gesonderte Prüfung und Freigabe ihres ACL-Diffs. Falls Neon solche Änderungen an einer verwalteten Datenbank nicht zulässt, bleibt der Login geschlossen.

## Freigabe 2 · Preview-Start und anschließende Produktion

1. Nur für die abgenommene Preview-Rolle den Login und die privaten Authentifizierungsdaten zulassen. Einen bereits geprüften Zielhost mit TLS `verify-full` und die bestätigten Startwerte `ZERO_DB_EXPECTED_NAME`, `ZERO_DB_EXPECTED_ROLE`, `ZERO_DB_EXPECTED_SCHEMA=public`, `ZERO_DB_EXPECTED_HOST` und `ZERO_DB_RESTRICTED_RUNTIME=true` für den Start einsetzen. Der bestehende Startup prüft die tatsächliche DB-Identität, anschließend die eingeschränkte Rolle, den Schema-Stand, den fehlenden Zugriff auf andere Datenbanken und die RLS-Bindung. Erst nach bestandener Prüfung werden vorhandene DDL-Initialisierungen im App-Pool übersprungen.
2. Die Logmeldung `[ZERO DB] Eingeschränkte Verbindung bestätigt` mit Dienst und aktivem Deploy abgleichen. Sie enthält ausschließlich Host, Datenbank, Login, Rolle, Schema und das am Client überprüfte TLS-Protokoll samt Prüfstatus. Reguläre Tests unter dem echten App-Login umfassen Zugriff auf eigene Daten, Ausschluss der Trust- und Sicherungsschemas, getrennte Zustände, Projekte, Figuren und Medien, Backend-Readiness und eine Roundtrip-Prüfung mit isolierten Daten. Gemeinsame Web-Mehrbenutzeranmeldung ist eine eigene Aufgabe. Der aktuelle Webserver authentifiziert weiterhin den einen Studio-Administrator pro Dienst.
3. Das Hauptstudio erhält eine eigene Freigabe erst nach bestandener Preview-Stufe. Der Produktionspool wird mit eigener Rolle und separatem Secret konfiguriert. Für `verify-full` den tatsächlich freigegebenen Produktionshost pinnen und den Pooler nur bei separat belegter Kompatibilität verwenden.

## Rückfall

- Vor dem Commit der Berechtigungsstufe genügt ein Transaktionsrollback. Danach die dokumentierten ACLs gegen den Istzustand vergleichen und die Rolle bei einem Fehler auf `NOLOGIN` halten. Etwaige neue Sitzungen müssen beendet sein, bevor Zugang als gesperrt gilt.
- Bei einem fehlgeschlagenen App-Start auf demselben Neon-Ziel zurückfallen, sofern der bisherige validierte Login und Quellstand mit dem aktuellen Schema und Datenbestand weiter kompatibel sind. Sonst den Dienst geschlossen halten und separat freigeben. Die alte Render-Datenbank ist kein Rückfallziel. Kein Restore einer älteren Revision als Teil des Rollbacks.
- Falls ein ACL-Rückfall nötig wird, nur die konkret gesicherten ACL-Einträge zurücksetzen und nachprüfen. RLS auf `zero_trust` und der aktive Datenbestand sind von diesem Rückfall ausgenommen.
