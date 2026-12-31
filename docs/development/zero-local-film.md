# ZERO Filmstudio für die Offline-Nutzung

Die Filmregie, der Zeicheneditor und der Schnitt sind auch als statisches Paket verfügbar. Es verwendet die vorhandenen Studio-Komponenten. Eigene Dateien gelangen über die Dateiauswahl in den Browser. Projektverwaltung, Serveranmeldung, Konten, Cloud-Aufträge und die Neon-Datenbank sind in diesem Einstieg nicht eingebunden.

## Auf dem iPhone

1. Die Filmseite mit Internet in Safari öffnen. Wer bereits das ZERO-Symbol hat, kann es behalten. Bei einer Aktualisierung zuerst offene Projekte sichern, ZERO vollständig schließen und über das Symbol online neu starten.
2. „Im offenen Fenster bereit“ bedeutet, dass Regie, Schnitt und Ausgabe im geladenen Fenster ohne Netz funktionieren. iOS kann das Fenster im Hintergrund beenden. Das optionale Filmbeispiel vor dem Flugmodus über „9 Einstellungen öffnen“ einlesen.
3. Für einen späteren Neustart über „Teilen“ und „Zum Home-Bildschirm“ ein Symbol hinzufügen, falls es noch fehlt. Auf dem Home-Bildschirm öffnen und dort „Offline einrichten“ wählen. Safari und das Symbol können getrennte Speicher verwenden.
4. Erst nach „Offline bereit“ ist der Start über die gespeicherte Ausgabe bestätigt. Bei Bedarf zusätzlich „Beispiel offline sichern“ wählen. Das Beispiel lässt sich nach einer Unterbrechung fortsetzen. Die Werkzeuge bleiben unabhängig davon verwendbar.
5. Die gesicherte Fassung im Flugmodus erneut über das Symbol starten. Eigene Projektdateien müssen lokal in „Auf meinem iPhone“ verfügbar sein.
6. Schnitt oder Zeichenprojekt über „Vorbereiten“ und anschließend „Laden“ sichern. Den Speicherort in „Dateien“ überprüfen. Eine einzelne Nao-Szene hat einen eigenen JSON-Entwurf. MP4 und bearbeitbares Projekt getrennt aufbewahren.

iOS kann die Websitedaten entfernen. Zum Einrichten, Wiederherstellen der App oder Aktualisieren braucht es wieder einen erreichbaren HTTPS-Ursprung. Ein Symbol ersetzt keine Sicherung der Projekte. Die App speichert eigene Änderungen nicht automatisch. Beim Schließen gehen ungesicherte Änderungen verloren.

## Auslieferung

`node tools/development/buildLocalFilm.mjs <neuer-Ordner>` erzeugt einen tragbaren Ordner mit relativen Pfaden und Manifest. Der optionale zweite Pfad verweist auf die drei geprüften Originaldateien aus „Abend und Nacht“. Ohne diesen Pfad enthält das Paket keine Beispielmedien. Der Schalter `--apple-preview` vor dem Ziel lässt das Webmanifest für die bestehende persönliche Testumgebung weg und behält die Apple-Metadaten bei. Dort erfolgt der Aufruf über `index.html`.

Der Standard-Build enthält das benötigte Programm, die Worker für die lokale Verarbeitung, die Audio-Bibliothek und Lizenzhinweise. Die mitgelieferten Zugriffshinweise in `_headers` ergänzen die Sicherheitsrichtlinie eines kompatiblen Hosts. Sie ersetzen keine Zugangskontrolle. Das Paket gehört in ein eigenes, zugriffsgeschütztes Verzeichnis mit HTTPS. Der lokale Worker ist auf genau dieses Verzeichnis beschränkt. Keine Weiterleitung zu einer öffentlichen Adresse einrichten. Für eine Veröffentlichung sind die bestehende Freigabe und die Lizenzbedingungen separat zu prüfen.

Das Beispiel wird in statischen Blöcken von höchstens 8 MiB ausgeliefert. Der Browser prüft Länge, Prüfsummen der Blöcke und die gesamte Datei. Neue Projekte, Videos und ausgewählte Dateien durchlaufen den vorhandenen Editor. Dieses Auslieferungsformat gibt keine neue Größenbeschränkung für Projekte vor.

## Zwei getrennte Schritte

Der Build enthält die für eine vollständige Bearbeitung notwendigen Module bereits im Einstieg, einschließlich Zeichnungen und AAC-Ausgabe. Der lokale Service Worker führt eine eigene, komprimierte Kopie der geprüften Werkzeuge mit. Er stellt die ursprüngliche Startseite ohne erneuten Abruf der HTML-Datei her. Eine veränderte oder zur Anmeldung umgeleitete Startseite wird somit nicht als App gespeichert. Der Status prüft nach Aktivierung den tatsächlichen Abruf der Startseite über den lokalen Worker.

Nur auf ausdrückliche Auswahl werden die acht geprüften Medienblöcke zusätzlich gespeichert. Bei fehlender Anmeldung, Platzmangel oder einer beschädigten Datei bleiben erfolgreich geladene Blöcke erhalten. Die Reparatur lädt nur fehlende Teile nach. Der vorherige Speicherbereich und andere Anwendungen derselben Domain werden nicht gelöscht.

## Prüfung und Grenzen

`node --import tsx --test tests/localFilm.test.mjs` prüft den statischen Build, beschädigte und unvollständige Dateien, volle Speicher, Reparatur und den Geltungsbereich des lokalen Workers. Eine Browserprüfung muss den ursprünglichen Server abschalten oder die Verbindung trennen und die App erneut öffnen. Sie prüft Zeichnung, Wiedergabe, Schnittänderung, Projekt vor und nach dem MP4-Export, Ton und Wiederaufnahme.

Das Gerät übernimmt die Rechenarbeit. Die Anwendung benötigt für diese Funktionen keinen externen KI-Auftrag. Die vorhandene Anime-Regie zeichnet eine vorgegebene Figur und drei einstellbare Bewegungsabläufe. Freie Szenen aus Text, autonome Folgenproduktion und unbegrenzte externe Rechenleistung sind damit nicht nachgewiesen. Die technischen Grenzen des Browsers für Speicher, Laufzeit, Video- und Audiocodecs gelten weiterhin.
