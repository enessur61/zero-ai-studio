# ZERO Filmstudio für die Offline-Nutzung

Die Filmregie, der Zeicheneditor und der Schnitt sind auch als statisches Paket verfügbar. Es verwendet die vorhandenen Studio-Komponenten. Eigene Dateien gelangen über die Dateiauswahl in den Browser. Projektverwaltung, Serveranmeldung, Konten, Cloud-Aufträge und die Neon-Datenbank sind in diesem Einstieg nicht eingebunden.

## Vom Dialog zum Film

„Anime-Dialog drehen“ verbindet ein Dialogbuch mit einer gezeichneten Hafenszene. Jede Zeile beginnt mit dem Rollennamen und einem Doppelpunkt. Ein Dialogbuch enthält höchstens zwei Rollen und 120 Zeilen mit je bis zu 132 Zeichen. Beim Umsortieren bleiben Aufnahme und Kamera am jeweiligen Satz derselben Figur. Für geänderte Sätze fragt ZERO vor dem Verwerfen der bisherigen Zuordnung nach.

- Die beiden Figuren haben eigene Augen, Mimik, Kleidung und Haare. Die Regie wählt für jeden Satz einen Bildausschnitt. Manuell stehen auch der Blick der zuhörenden Figur, die Träne, der Hafen, die Signallampe, der Papierkranich, der Brief und zwei Bewegungen der Figur mit Kapuze zur Wahl. Beim Abspielen folgt die Vorschau der Tonspur.
- Eigene Aufnahmen je Zeile sind M4A oder WAV unter 8 MB. „Mehrere Sätze aus einer Sprachmemo“ verarbeitet eine Aufnahme bis 120 Sekunden für beide Rollen oder nur eine Figur. ZERO erkennt Pausen und ordnet die Abschnitte in der Reihenfolge des Texts zu. Es erkennt weder gesprochene Wörter noch die Identität einer Stimme. Bei einer abweichenden Zahl von Abschnitten oder unpassender Länge bleibt das Buch unverändert. Die Vorschau erlaubt das Anhören vor der Übernahme. Die aufgeteilten Spuren verwenden PCM16 mit 48 kHz. Die ursprüngliche Sprachmemo separat aufbewahren.
- In der privaten Ausgabe erzeugt „Fehlende Zeilen sprechen“ auf Wunsch synthetische deutsche Probestimmen. Eigene Aufnahmen bleiben dabei erhalten. „Zeile neu sprechen“ ist auf künstliche Proben beschränkt. Zeilen ohne zugewiesene Stimme bleiben beim Export stumm. Ihr Text kann im Bild und in der SRT-Datei erscheinen.
- Das Dialogbuch plant 24 Bilder pro Sekunde und maximal zehn Sekunden pro Einstellung. Feste Zielzeiten von 15, 30, 60, 80 und 120 Sekunden ändern nur die Pausen. Zu kurze und zu lange Vorgaben führen zu einer Meldung. Die 120 Sekunden gelten für einen gesprochenen Abschnitt im lokalen Renderer. Der Schnitt hat eigene Grenzen, darunter 120 Einstellungen, 20 Minuten Gesamtdauer und 220 MiB für die MP4-Ausgabe. Es gibt keine 20-MB-Grenze im Studio.
- „Dialog sichern“ erzeugt ein bearbeitbares `.zero` mit der Kennung `ZERO-Dialog-1`. Es enthält das Buch, Bildregie, Serienangaben und die einzelnen Tondateien. „Im Schnitt bearbeiten“ übergibt die geprüften H.264-Spuren mitsamt Dialog und Geräuschen. `ZERO-Cut-3` ordnet beim Verschieben oder Kopieren auch Stimme und Untertitel der jeweiligen Einstellung zu. Ältere Schnittprojekte behalten ihre bisherigen Formate. Für eine durchgehende Tonaufnahme und einzelne Stimmen gelten getrennte Mischwege.

## Unterbrechungen beim Export

„Nach Neustart weiterdrehen“ ist im lokalen Filmstudio freiwillig. Beim Export speichert ZERO den aktuellen Dialog samt Aufnahmen und dann jede fertig geprüfte stumme Bildspur in der vorhandenen IndexedDB des Browsers. Für jedes Filmstudio-Verzeichnis gibt es einen Drehstand. Der Stand ist im selben Browserprofil einsehbar. Änderungen am Dialogbuch werden separat gesichert. Eine neue Fassung überschreibt den vorhandenen Drehstand nicht.

„Drehstand öffnen“ prüft das Buch, die Prüfsummen, die Bildzuordnung, die Zeitstempel und das Format der gespeicherten Spuren. Nur passende Spuren werden wiederverwendet. Der Ton wird aus den einzelnen Aufnahmen und Geräuschen neu gemischt. Schlägt das Speichern einer weiteren Bildspur fehl, bleibt der letzte vollständige Eintrag erhalten. Ein anderer Tab kann einen zwischenzeitlich geänderten Stand weder ergänzen noch löschen. „Drehstand entfernen“ verlangt eine zweite Bestätigung und betrifft nur diesen lokalen Eintrag.

## Auf dem iPhone

1. Die Filmseite mit Internet in Safari öffnen. Wer bereits das ZERO-Symbol hat, kann es behalten. Bei einer Aktualisierung zuerst offene Projekte sichern, ZERO vollständig schließen und über das Symbol online neu starten.
2. „Im offenen Fenster bereit“ bedeutet, dass Regie, Schnitt und Ausgabe im geladenen Fenster ohne Netz funktionieren. iOS kann das Fenster im Hintergrund beenden. Das optionale Filmbeispiel vor dem Flugmodus über „9 Einstellungen öffnen“ einlesen.
3. Für einen späteren Neustart über „Teilen“ und „Zum Home-Bildschirm“ ein Symbol hinzufügen, falls es noch fehlt. Auf dem Home-Bildschirm öffnen und dort „Offline einrichten“ wählen. Safari und das Symbol können getrennte Speicher verwenden.
4. „Offline bereit“ bestätigt den Abruf der Startseite über die gespeicherte Ausgabe. Der Start nach dem Schließen im Flugmodus ist eine eigene Prüfung. Bei Bedarf zusätzlich „Beispiel offline sichern“ wählen. Das Beispiel lässt sich nach einer Unterbrechung fortsetzen. Die Werkzeuge bleiben unabhängig davon verwendbar.
5. Die gesicherte Fassung im Flugmodus erneut über das Symbol starten. Eigene Projektdateien müssen lokal in „Auf meinem iPhone“ verfügbar sein.
6. Schnitt oder Zeichenprojekt über „Vorbereiten“ und anschließend „Laden“ sichern. Den Speicherort in „Dateien“ überprüfen. Eine einzelne Nao-Szene hat einen eigenen JSON-Entwurf. MP4 und bearbeitbares Projekt getrennt aufbewahren.

iOS kann die Websitedaten entfernen. Zum Einrichten, Wiederherstellen der App oder Aktualisieren braucht es wieder einen erreichbaren HTTPS-Ursprung. Ein Symbol ersetzt keine Sicherung der Projekte. Der optionale Drehstand erfasst die Fassung beim Export. Beim Schließen gehen andere ungesicherte Änderungen verloren.

## Auslieferung

`node tools/development/buildLocalFilm.mjs <neuer-Ordner>` erzeugt einen tragbaren Ordner mit relativen Pfaden und Manifest. Der optionale zweite Pfad verweist auf die drei geprüften Originaldateien aus „Abend und Nacht“. Ohne diesen Pfad enthält das Paket keine Beispielmedien. Der Schalter `--apple-preview` vor dem Ziel lässt das Webmanifest für die bestehende persönliche Testumgebung weg und behält die Apple-Metadaten bei. Dort erfolgt der Aufruf über `index.html`. Der Link `index.html?dialog=40` erreicht die Dialogregie auch beim Wechsel von der alten Ausgabe. Die bisherige Offline-Version bleibt für geöffnete Fenster erhalten.

Der private Build kann nach `--apple-preview` den Schalter `--sprechprobe` verwenden. Der dritte Pfad enthält drei anhand ihrer Prüfsummen freigegebene Sprachdateien aus „Die zweite Seite“. Der vierte Pfad verweist auf das geprüfte Dialogbuch „Nachtpost · Das dritte Licht“. Das Buch wird erst beim Öffnen abgerufen. Bei eingerichtetem Offline-Speicher legt der Worker eine geprüfte Kopie ab, soweit Platz verfügbar ist. Die synthetische Sprechprobe lädt erst auf Anforderung rund 19 MB aus demselben privaten Verzeichnis. Lizenz und Herkunft von eSpeak NG sind dort unter `speech/LICENSE.txt` abrufbar. Die Standardausgabe enthält keine Sprachengine.

Der Standard-Build enthält das benötigte Programm, die Worker für die lokale Verarbeitung, die Audio-Bibliothek und Lizenzhinweise. Die mitgelieferten Zugriffshinweise in `_headers` ergänzen die Sicherheitsrichtlinie eines kompatiblen Hosts. Sie ersetzen keine Zugangskontrolle. Das Paket gehört in ein eigenes, zugriffsgeschütztes Verzeichnis mit HTTPS. Der lokale Worker ist auf genau dieses Verzeichnis beschränkt. Keine Weiterleitung zu einer öffentlichen Adresse einrichten. Für eine Veröffentlichung sind die bestehende Freigabe und die Lizenzbedingungen separat zu prüfen.

Das Beispiel wird in statischen Blöcken von höchstens 8 MiB ausgeliefert. Der Browser prüft Länge, Prüfsummen der Blöcke und die gesamte Datei. Neue Projekte, Videos und ausgewählte Dateien durchlaufen den vorhandenen Editor. Dieses Auslieferungsformat gibt keine neue Größenbeschränkung für Projekte vor.

## Zwei getrennte Schritte

Der Build enthält die für eine vollständige Bearbeitung notwendigen Module bereits im Einstieg, einschließlich Zeichnungen und AAC-Ausgabe. Der lokale Service Worker führt eine eigene, komprimierte Kopie der geprüften Werkzeuge mit. Er stellt die ursprüngliche Startseite ohne erneuten Abruf der HTML-Datei her. Eine veränderte oder zur Anmeldung umgeleitete Startseite wird somit nicht als App gespeichert. Der Status prüft nach Aktivierung den tatsächlichen Abruf der Startseite über den lokalen Worker.

Nur auf ausdrückliche Auswahl werden die acht geprüften Medienblöcke zusätzlich gespeichert. Bei fehlender Anmeldung, Platzmangel oder einer beschädigten Datei bleiben erfolgreich geladene Blöcke erhalten. Die Reparatur lädt nur fehlende Teile nach. Eine Aktualisierung liest passende Beispieldateien und Sprachmodule erneut aus dem vorigen lokalen Speicher. Sie prüft deren Inhalt und behält bei einem Speicherfehler den alten Bestand. Andere Anwendungen derselben Domain bleiben unberührt.

## Prüfung und Grenzen

`node --import tsx --test tests/localFilm.test.mjs` prüft den statischen Build, beschädigte und unvollständige Dateien, volle Speicher, Reparatur und den Geltungsbereich des lokalen Workers. Eine Browserprüfung muss den ursprünglichen Server abschalten oder die Verbindung trennen und die App erneut öffnen. Sie prüft Zeichnung, Wiedergabe, Schnittänderung, Projekt vor und nach dem MP4-Export, Ton und Wiederaufnahme.

Das Gerät übernimmt die Rechenarbeit. Die Anwendung benötigt für diese Funktionen keinen externen KI-Auftrag. Die Anime-Regie setzt Dialoge mit zwei vorgezeichneten, anpassbaren Figuren prozedural um. Automatisch erzeugte freie Kulissen, neuronale Bewegungen und natürliche Stimmen in Serienqualität bleiben offen. Die technischen Grenzen des Browsers für Speicher, Laufzeit, Video- und Audiocodecs gelten weiterhin.
