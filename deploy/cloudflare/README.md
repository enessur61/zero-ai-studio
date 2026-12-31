# Privates Hauptstudio

Der bestehende Cloudflare Worker liefert die Produktionsdateien des gesamten Studios unter `/` aus. Unter `/film/` bleibt der separat installierbare Geräteeditor mit seinem eigenen Service Worker. Dessen lokale Projekte gehören zum jeweiligen Browserprofil. Die Installation, der Umzug oder das Löschen eines Homescreen-Symbols überträgt diese Projekte nicht in die Datenbank.

## Datenfluss und Grenzen

1. Cloudflare Access schützt den ganzen Worker einschließlich der statischen Dateien. Zulässig sind genau die bestehende Eigentümerregel und der für Kontomitglieder eingeschränkte Identitätsanbieter. Die Vorschauadressen sind aus. Die API verifiziert zusätzlich Signatur, Aussteller, Zielanwendung, Ablauf, Typ und Eigentümer des Access-Tokens.
2. Der Worker reicht bei `/api/` nur die im Protokoll benötigten Header weiter. Er setzt für die private Neon Function eine eigene, verdeckte Serverkennung. Die Function verweigert direkte Anfragen ohne diese Kennung. Keine Cookies, Access-Identitäten oder Datenbankzugänge an den jeweils anderen Dienst weiterreichen. Es gibt keine öffentliche Anmeldealternative.
3. Die Function führt den Express-Router in Node 24 ohne TCP-Listener, Aufräumaufträge oder Migrationen beim Start aus. Der Pool prüft jede Verbindung. Er ist auf die eingeschränkte Rolle `zero_cfl_studio` im Zweig `zero-cloudflare-main` mit bestätigter Branch-ID, Zielhost und TLS festgelegt. Fehlende Daten lösen keine Initialisierung aus. Die alte Hauptdatenbank und die bisherige Preview sind keine Ausweichziele.
4. Der Ausgangsstand in `zero_final_checkpoint_cfl.initial_state` ist für die App unzugänglich. Ein Trigger verlangt für Änderungen an der Hauptzeile genau die nächste Revision. Bei einem Konflikt ist der aktuelle Stand neu zu lesen. Die Invoker-View ergänzt die Eigentümerzuordnung nur für das geprüfte ältere Figurenprofil. Neue Speicherungen gehen ausschließlich in den Zweig. Es gibt keine automatische Synchronisierung oder Rückübertragung.
5. ZIP-Exporte prüfen den Quelltext gegen den mitgelieferten Dateikatalog. Die komprimierten Bausteine liegen in einer Tabelle mit Lesezugriff für die App. Nur die im Paket aufgeführten Dateien werden aufgenommen. Die Serverumgebung gehört nie zum ZIP. Eine ZIP-Vorschau ändert keine Projekte. Die Wiederherstellung ist ein getrennter, bestätigungspflichtiger Schritt.
6. HTTP-Uploads ab mehr als 9 MiB benutzen auf diesem Host für unterstützte Formate den binären WebSocket-Transport. Nur nach vollständig quittierten Blöcken und expliziter Freigabe greift die normale API mit ihren bisherigen Prüfungen. Bei einem Verbindungsabbruch nach der Freigabe den Projektstand abgleichen. Eine erneute Übermittlung könnte sonst dieselbe Änderung zweimal auslösen.

Bei einem verbrauchten Gratis-Kontingent darf kein kostenpflichtiger Tarif oder Ersatzdienst aktiviert werden. Es laufen keine externen Modell-, GPU- oder Render-Aufträge beim Start. Die möglichen Produktionsarten hängen von den vorhandenen und freigegebenen Geräten, Modellen und Kontingenten ab. Lokale Dateien und vom Gerät heruntergeladene Modelle sind kein Teil des Neon-Zweigs.

## Prüfung und Paketierung

Node 22.24 oder eine kompatible Toolchain und die beiden gesperrten npm-Abhängigkeitsstände verwenden. Alle folgenden Pfade gehen vom Repository-Stamm aus. Das Ausgabeverzeichnis muss jeweils neu sein und außerhalb des Quellbaums liegen. Der Build liest die Dateien des aktuellen, geprüften Git-Index aus dem Arbeitsverzeichnis. Änderungen vor der Freigabe kontrollieren.

```sh
npm ci
npm ci --prefix deploy/cloudflare
npm test --prefix deploy/cloudflare
node --import tsx --test tests/cloudflareStudio.test.mjs
node deploy/cloudflare/build.mjs "$OUT/release"
node node_modules/vite/bin/vite.js build --outDir "$OUT/web"
node deploy/cloudflare/assets.mjs "$OUT/web" "$EDITOR_DIR" "$EDITOR_RECORD" "$OUT/site"
```

`EDITOR_DIR` enthält den freigegebenen Editor unter `film/` und dessen `_headers`. `EDITOR_RECORD` enthält die gespeicherte Editor-Dateiliste mit Größen, Hashes und Inhaltstypen. Der Build bricht bei Abweichungen ab. Die statische Lieferung umfasst das Verzeichnis `site`, die Asset-Konfiguration aus `site.json`, die Regeln aus `site.headers` und das Modul `release/worker.js`. Die zum Deployment gehörenden Prüfsummen separat aufbewahren. Keine Zugangsdaten in einen Build oder in Protokolle schreiben.

## Aktualisierungen

- Für ein Update des bestehenden Zweigs keine Initialisierungs-SQL ausführen. Die Dateien `branch.sql`, `legacy-cast.sql` und `release-files.sql` dokumentieren einmalige, geprüfte Schritte auf der abgetrennten Kopie. Sie sind kein Skript zum Aktualisieren einer laufenden Datenbank.
- Vor dem Übertragen Zweigbindung, Zugriffsrechte, Migrationsprüfsummen, Tarif und verfügbaren Speicher prüfen. Fehlende, durch ihren Hash identifizierte Quellbausteine aus `release/blobs` ausschließlich ergänzen. Die Function erhält `release/function.zip`. Die vorhandenen Secret-Bindungen beibehalten. Den neuen Stand erst nach erfolgreicher Aktivierung der Function mit reinen Lesezugriffen und einer ZIP-Vorschau abnehmen.
- Das Hauptstudio als neue Version des bestehenden Workers bereitstellen. Vor der Umschaltung Konto, Worker, Version, Asset-Verzeichnis, Modulbytes, Header, Access-Ziel und einzelne Eigentümerregel prüfen. Keinen weiteren öffentlichen Host anlegen. Den aktiven Anteil erst dann auf 100 Prozent setzen und den Anmeldeschutz von Startseite, Editor, Dateien und API erneut prüfen.
- Bei einer Störung eine geprüfte Vorgängerversion des Workers unter unverändertem Access-Schutz auswählen. Bei Bedarf die zuvor geprüfte, zum Datenbankschema passende Function-Version erneut aktivieren. Vorhandene Speicherstände, Branches und Sicherungen dabei unverändert lassen. Keine automatischen Schreibtests im Live-Studio.
