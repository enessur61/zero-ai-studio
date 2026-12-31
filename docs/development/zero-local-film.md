# ZERO Filmstudio für die Offline-Nutzung

Die Filmregie, der Zeicheneditor und der Schnitt sind auch als statisches Paket verfügbar. Es verwendet die vorhandenen Studio-Komponenten. Eigene Dateien gelangen über die Dateiauswahl in den Browser. Projektverwaltung, Serveranmeldung, Konten, Cloud-Aufträge und die Neon-Datenbank sind in diesem Einstieg nicht eingebunden.

## Auf dem iPhone

1. Die private Filmseite mit Internet in Safari öffnen. Über „Teilen“ und „Zum Home-Bildschirm“ ein Symbol hinzufügen.
2. Die Seite mit dem neuen Symbol öffnen und dort „Offline einrichten“ wählen. Bis „Offline bereit“ warten. Safari und ein Home-Bildschirm-Symbol können getrennte Speicher verwenden.
3. Das Fenster schließen und im Flugmodus erneut über das Symbol starten. Die eigenen Projektdateien müssen lokal in „Auf meinem iPhone“ verfügbar sein.
4. Schnitt oder Zeichenprojekt über „Vorbereiten“ und anschließend „Laden“ sichern. Den Speicherort in „Dateien“ überprüfen. Eine einzelne Nao-Szene hat einen eigenen JSON-Entwurf. MP4 und bearbeitbares Projekt getrennt aufbewahren.

iOS kann die Websitedaten entfernen. Zum Einrichten, Wiederherstellen der App oder Aktualisieren braucht es wieder einen erreichbaren HTTPS-Ursprung. Ein Symbol ersetzt keine Sicherung der Projekte. Die App speichert eigene Änderungen nicht automatisch. Beim Schließen gehen ungesicherte Änderungen verloren.

## Auslieferung

`node tools/development/buildLocalFilm.mjs <neuer-Ordner>` erzeugt einen tragbaren Ordner mit relativen Pfaden und Manifest. Der optionale zweite Pfad verweist auf die drei geprüften Originaldateien aus „Abend und Nacht“. Ohne diesen Pfad enthält das Paket keine Beispielmedien. Der Schalter `--apple-preview` vor dem Ziel lässt das Webmanifest für die bestehende persönliche Testumgebung weg und behält die Apple-Metadaten bei. Dort erfolgt der Aufruf über `index.html`.

Der Standard-Build enthält das benötigte Programm, die Worker für die lokale Verarbeitung, die Audio-Bibliothek und Lizenzhinweise. Die mitgelieferten Zugriffshinweise in `_headers` ergänzen die Sicherheitsrichtlinie eines kompatiblen Hosts. Sie ersetzen keine Zugangskontrolle. Das Paket gehört in ein eigenes, zugriffsgeschütztes Verzeichnis mit HTTPS. Der lokale Worker ist auf genau dieses Verzeichnis beschränkt. Keine Weiterleitung zu einer öffentlichen Adresse einrichten. Für eine Veröffentlichung sind die bestehende Freigabe und die Lizenzbedingungen separat zu prüfen.

Das Beispiel wird in statischen Blöcken von höchstens 8 MiB ausgeliefert. Der Browser prüft Länge, Prüfsummen der Blöcke und die gesamte Datei. Neue Projekte, Videos und ausgewählte Dateien durchlaufen den vorhandenen Editor. Dieses Auslieferungsformat gibt keine neue Größenbeschränkung für Projekte vor.

## Prüfung und Grenzen

`node --import tsx --test tests/localFilm.test.mjs` prüft den statischen Build, beschädigte und unvollständige Dateien, volle Speicher, Reparatur und den Geltungsbereich des lokalen Workers. Eine Browserprüfung muss den ursprünglichen Server abschalten oder die Verbindung trennen und die App erneut öffnen. Sie prüft Zeichnung, Wiedergabe, Schnittänderung, Projekt vor und nach dem MP4-Export, Ton und Wiederaufnahme.

Das Gerät übernimmt die Rechenarbeit. Die Anwendung benötigt für diese Funktionen keinen externen KI-Auftrag. Die vorhandene Anime-Regie zeichnet eine vorgegebene Figur und drei einstellbare Bewegungsabläufe. Freie Szenen aus Text, autonome Folgenproduktion und unbegrenzte externe Rechenleistung sind damit nicht nachgewiesen. Die technischen Grenzen des Browsers für Speicher, Laufzeit, Video- und Audiocodecs gelten weiterhin.
