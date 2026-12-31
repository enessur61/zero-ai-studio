# ZERO AI Studio · Ergebnis der 98 Einzelprüfungen

## Entwicklungsstand vom 30. Dezember 2026

**40 Ziele sind im geprüften Umfang erfüllt. 58 sind teilweise umgesetzt und brauchen weitere Arbeit oder Abnahme.** Alle 98 Ziele haben jetzt mindestens eine Umsetzung im Code.

Die [Eingangsprüfung](zero-master-98-20261230.md) ergab 38 erfüllte, 59 teilweise umgesetzte und ein fehlendes Ziel. Die Bewertung hat sich bei drei Punkten geändert.

| Nr. | Funktion | Vorher | Jetzt | Beleg |
| ---: | --- | --- | --- | --- |
| 37 | Perspektivwechsel | Teilweise | Erfüllt | Zwei Sprecherfenster in allen 48 geprüften Szenenvarianten. |
| 50 | Seriengedächtnis | Teilweise | Erfüllt | 122 Projektverknüpfungen, Ereignisse und Szenenfassungen vollständig zurückgelesen. |
| 51 | Langfristige Handlung | Offen | Teilweise | Gespeicherte Bögen über Staffeln. Menschen bestimmen die Handlung und bestätigen die Übergabe. |

### Zählweise und Grenzen

Die Punkte folgen der Reihenfolge der Aufzählungen in den Abschnitten 2 bis 11 des [Masterplans](../../ZERO_MASTER_PLAN.md). Die gesonderte Liste der 15 Filmarten ist in Abschnitt 8 enthalten. Die sieben Freigaben V24 bis V30 in Abschnitt 25 bleiben gesondert offen.

„Erfüllt“ bezeichnet den jeweils beschriebenen, integrierten und überprüften Ablauf. „Teilweise“ weist auf fehlenden Funktionsumfang, fehlende Qualitätsnachweise oder eine fehlende Geräteabnahme hin. Der Bewertungsmaßstab ist für beide Prüfungen gleich.

Die Zeilenangaben gelten für `96962667a537e8c1789fde1b7da5e6b3448874c7`. Die Datei des Masterplans entspricht dem GitHub-Kandidaten `e7e96c2bdd580a2f3f50205f52a4edf6c2a86a6d`. Der Bericht verweist auf 104 Implementierungsdateien und 113 Testdateien.

### Nachweise

- Der vollständige Lauf bestand mit 307 von 307 Prüfschritten. Alle 305 registrierten Testdateien, TypeScript und der Produktions-Build liefen erneut. Keine Testergebnisse wurden wiederverwendet.
- Auf Neon Free wurde die Serienlogik in der getrennten Entwicklerdatenbank mit synthetischen Daten geprüft. Vier JSONB-Stände kamen unverändert zurück. Die temporären Tabellen wurden beim Abschluss entfernt. Drei veraltete Schreibvorgänge und ein doppeltes Anlegen blieben wirkungslos.
- Auch der getrennte Durchlauf mit einem 240 Zeichen langen Serientitel behielt alle vier Fassungen. Ein weiterer Test erfasste 122 Projekte. Folge 101 blieb verknüpft. Bei zwei lokalen Neustarts mit dem PostgreSQL-Speichercode und PGlite 18.7 waren zuletzt beide Pläne und 125 Testprojekte vorhanden.
- Drei lokale Filme umfassen je 80 Sekunden, 1.920 Bilder und zwölf Sprechabschnitte. Der größte im Abgleich der Sprachspuren gemessene absolute Versatz betrug 0 ms. Der Abgleich misst weder Natürlichkeit noch die Lippenstellung im Bild.
- Für die kleine Kopie wird ein bestehendes MP4 lokal konvertiert. Jede freigegebene Kopie muss unter 20.000.000 Byte bleiben. Stimmen und Bilder stammen aus den jeweiligen Originalfilmen.
- Die Abnahme auf einem physischen iPhone steht nach dem WebKit-Test noch aus. Die Vollständigkeit des produktiven Archivs bleibt gesondert zu prüfen. Aus den Ergebnissen folgt keine Freigabe zur Löschung alter Daten.

### Technische Messung der drei Testfolgen

Die Testfilme entstanden auf dem Stand `c88301f3`. Der spätere Abgleich der Titellänge änderte den Bild- und Tonexport nicht. Neben der Studio-Prüfung dekodierte das separate Skript `zero-iphone/test/series-quality.mjs` sämtliche 11.520 Bilder der sechs Dateien. Die AAC-Pakete und Lautheitswerte jeder Kopie stimmen mit ihrem Original überein.

| Folge | Original | Kopie | Lautheit in LUFS | Spitze in dBTP | Schwarzphasen | Standbilder |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| S1 F1 · Im alten Funkhaus | 51,57 MB | 12,03 MB | -18,3 | -1,8 | 0 | 0 |
| S1 F2 · Der zweite Ruf | 51,43 MB | 12,03 MB | -18,5 | -1,2 | 0 | 0 |
| S2 F1 · Das Licht im Hafen | 51,62 MB | 12,07 MB | -18,3 | -1,1 | 0 | 0 |

Die letzten beiden Spalten beziehen sich auf die kleinen Kopien. Die Prüfung meldet Schwarzphasen ab 0,5 Sekunden und Standbilder ab 1,5 Sekunden. Sie misst keine Schauspiel- oder Sprecherqualität.

### Übersicht

| Bereich | Ziele | Erfüllt | Teilweise |
| --- | ---: | ---: | ---: |
| Modellauswahl | 01–09 | 3 | 6 |
| Video und Animation | 10–19 | 2 | 8 |
| Stimmen | 20–30 | 3 | 8 |
| Figuren und Lippenbewegung | 31–39 | 6 | 3 |
| Ton und Musik | 40–48 | 3 | 6 |
| Serien und Kontinuität | 49–60 | 4 | 8 |
| Filmstile | 61–66 | 1 | 5 |
| Aufträge und Speicher | 67–78 | 8 | 4 |
| Qualitätsprüfung | 79–87 | 3 | 6 |
| Produktion und Export | 88–98 | 7 | 4 |
| **Gesamt** | **98** | **40** | **58** |

## Abschnitt 2 · Modellauswahl

### 01 · Automatische Erkennung von Aufgabe, Stil, Komplexität und Qualitätsanforderungen.

**Teilweise** · [Vorgabe in Zeile 17](../../ZERO_MASTER_PLAN.md#L17)

ZERO erkennt Textaufgaben, Medienwünsche, Stile und explizite Auflösungswünsche. Kurze Grüße haben eine eigene Klasse.

**Noch offen** · Eine belastbare gemeinsame Bewertung von Komplexität und Qualitätsbedarf über alle Studios fehlt.

**Code** · [`lib/intelligentModelRouter.ts L6–19`](../../lib/intelligentModelRouter.ts#L6-L19) · [`lib/productionSpecification.ts L140–155`](../../lib/productionSpecification.ts#L140-L155) · [`src/zero/intelligence/goalRouter.ts L45–75`](../../src/zero/intelligence/goalRouter.ts#L45-L75)

**Tests** · [`tests/intelligentModelRouter.test.ts`](../../tests/intelligentModelRouter.test.ts) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts)

### 02 · Automatische Modellwahl unmittelbar beim Erstellen, Senden oder Produzieren.

**Teilweise** · [Vorgabe in Zeile 18](../../ZERO_MASTER_PLAN.md#L18)

Der Chat wählt beim Senden, der Director vor dem Produktionsstart. Beide prüfen verfügbare Kandidaten.

**Noch offen** · Die automatische Wahl ist nicht für jede Erstellungsart mit einem tatsächlich verfügbaren Modell belegt.

**Code** · [`server.ts L1529–1535`](../../server.ts#L1529-L1535) · [`components/FilmDirectorView.tsx L1226–1242`](../../components/FilmDirectorView.tsx#L1226-L1242) · [`server/zeroRouter.ts L27–62`](../../server/zeroRouter.ts#L27-L62)

**Tests** · [`tests/zeroRouter.test.ts`](../../tests/zeroRouter.test.ts) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs)

### 03 · Unterstützung für Chat, Recherche, Programmierung, Drehbuch, Bilder, Video, Animation, Stimmen, Musik und Export.

**Teilweise** · [Vorgabe in Zeile 19](../../ZERO_MASTER_PLAN.md#L19)

Der Router trennt Text-, Medien- und Filmziele. Der Filmplan führt auch Musik, Animation und Export als Schritte.

**Noch offen** · Für alle zehn Einsatzarten fehlt der durchgängige Nachweis der jeweils passenden automatischen Ausführung.

**Code** · [`src/zero/intelligence/goalRouter.ts L45–75`](../../src/zero/intelligence/goalRouter.ts#L45-L75) · [`server/zeroRouter.ts L66–118`](../../server/zeroRouter.ts#L66-L118) · [`src/zero/compiler/infinityProductionPlan.ts L70–97`](../../src/zero/compiler/infinityProductionPlan.ts#L70-L97)

**Tests** · [`tests/infinityProductionPlan.test.ts`](../../tests/infinityProductionPlan.test.ts) · [`tests/zeroWorkspaceGoal.integration.test.mjs`](../../tests/zeroWorkspaceGoal.integration.test.mjs)

### 04 · Intelligente Kombination mehrerer spezialisierter Modelle.

**Teilweise** · [Vorgabe in Zeile 20](../../ZERO_MASTER_PLAN.md#L20)

Das Studio plant Bildreferenzen, Rollenstimmen und Videomodelle je Szene gemeinsam.

**Noch offen** · Eine reale Produktion mit mehreren passenden externen Modellen unter bestätigtem Gratis-Kontingent steht aus.

**Code** · [`src/zero/intelligence/filmMediaRouter.ts L107–154`](../../src/zero/intelligence/filmMediaRouter.ts#L107-L154) · [`components/FilmDirectorView.tsx L1691–1707`](../../components/FilmDirectorView.tsx#L1691-L1707)

**Tests** · [`tests/newFilmVideoRoutes.test.mjs`](../../tests/newFilmVideoRoutes.test.mjs) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs)

### 05 · Prüfung von Verfügbarkeit, kostenlosen Kontingenten, Hardwareanforderungen und Kompatibilität.

**Teilweise** · [Vorgabe in Zeile 21](../../ZERO_MASTER_PLAN.md#L21)

Die Auswahl prüft Freigaben, Laufzeitmeldungen, das Tagesbudget und die verfügbare GPU-Zeit.

**Noch offen** · Ein Gerätetest für die nötige Leistung und Kompatibilität aller angebotenen Modelle fehlt.

**Code** · [`src/zero/core/modelEligibility.ts L14–50`](../../src/zero/core/modelEligibility.ts#L14-L50) · [`server/modelActivationPolicy.ts L200–215`](../../server/modelActivationPolicy.ts#L200-L215) · [`lib/zeroGpuReadiness.ts L188–230`](../../lib/zeroGpuReadiness.ts#L188-L230)

**Tests** · [`tests/modelActivationPolicy.test.ts`](../../tests/modelActivationPolicy.test.ts) · [`tests/zeroGpuReadiness.test.mjs`](../../tests/zeroGpuReadiness.test.mjs)

### 06 · Kontrollierte kostenlose Modellalternativen bei Ausfällen.

**Erfüllt** · [Vorgabe in Zeile 22](../../ZERO_MASTER_PLAN.md#L22)

Ein klarer lokaler Vorbereitungsfehler erlaubt den Wechsel zur geprüften Ersatzstimme. Bei unbekanntem Auftragsstand oder fehlender Alternative stoppt ZERO.

**Grenze** · Der kontrollierte Wechsel ist getestet. Er garantiert keine ständig verfügbare Alternative.

**Code** · [`lib/intelligentModelRouter.ts L60–85`](../../lib/intelligentModelRouter.ts#L60-L85) · [`src/zero/intelligence/filmMediaRouter.ts L51–65`](../../src/zero/intelligence/filmMediaRouter.ts#L51-L65)

**Tests** · [`tests/intelligentModelRouter.test.ts`](../../tests/intelligentModelRouter.test.ts) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs)

### 07 · Keine manuelle Modellauswahl als Voraussetzung.

**Erfüllt** · [Vorgabe in Zeile 23](../../ZERO_MASTER_PLAN.md#L23)

Chat und Filmproduktion können ohne konkrete Modell-ID starten. Der automatische Weg behält die nötigen Freigaben bei.

**Grenze** · Eine blockierte Ressource kann den Start weiterhin verhindern.

**Code** · [`server/zeroRouter.ts L27–54`](../../server/zeroRouter.ts#L27-L54) · [`components/FilmDirectorView.tsx L1226–1242`](../../components/FilmDirectorView.tsx#L1226-L1242) · [`src/zero/intelligence/filmMediaRouter.ts L73–99`](../../src/zero/intelligence/filmMediaRouter.ts#L73-L99)

**Tests** · [`tests/zeroRouter.test.ts`](../../tests/zeroRouter.test.ts) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs)

### 08 · Keine unbeabsichtigte Qualitätsreduzierung.

**Teilweise** · [Vorgabe in Zeile 24](../../ZERO_MASTER_PLAN.md#L24)

Explizite Anforderungen an Dialog, Einzelstimmen und Bildformat begrenzen die Ersatzwahl.

**Noch offen** · Ein Vergleich der sichtbaren und hörbaren Qualität vor und nach jedem Wechsel fehlt.

**Code** · [`lib/directorModelRouter.ts L36–67`](../../lib/directorModelRouter.ts#L36-L67) · [`src/zero/intelligence/filmMediaRouter.ts L51–65`](../../src/zero/intelligence/filmMediaRouter.ts#L51-L65) · [`lib/productionSpecification.ts L140–155`](../../lib/productionSpecification.ts#L140-L155)

**Tests** · [`tests/directorModelRouter.test.ts`](../../tests/directorModelRouter.test.ts) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs)

### 09 · Strikte 0-Euro-Kostensperre.

**Erfüllt** · [Vorgabe in Zeile 25](../../ZERO_MASTER_PLAN.md#L25)

Der Server blockiert unbekannte Anbieter, bezahlte Modelle und fehlende Freigaben. Der Kostenrahmen muss auf null stehen.

**Grenze** · Die Sperre im Code ist geprüft. Tarife und Freikontingente müssen bei Nutzung aktuell bestätigt sein.

**Code** · [`server/zeroCostGuard.ts L123–157`](../../server/zeroCostGuard.ts#L123-L157) · [`server/modelActivationPolicy.ts L200–215`](../../server/modelActivationPolicy.ts#L200-L215) · [`src/zero/core/modelEligibility.ts L39–52`](../../src/zero/core/modelEligibility.ts#L39-L52)

**Tests** · [`tests/zeroCostGuard.test.ts`](../../tests/zeroCostGuard.test.ts) · [`tests/zeroRouter.test.ts`](../../tests/zeroRouter.test.ts) · [`tests/quotaGuardHardening.test.ts`](../../tests/quotaGuardHardening.test.ts)

## Abschnitt 3 · Video und Animation

### 10 · Echte bewegte KI-Szenen statt Standbildern.

**Teilweise** · [Vorgabe in Zeile 31](../../ZERO_MASTER_PLAN.md#L31)

LTX- und SadTalker-Pfade prüfen Eingaben, Schnittstelle und Budget. Lokal entstehen bewegte 3D-Storyboards.

**Noch offen** · Eine neue durchgängig neuronal erzeugte Folge mit gültiger Freigabe und guter Bewegung ist nicht belegt.

**Code** · [`lib/zeroGpuVideo.ts L31–82`](../../lib/zeroGpuVideo.ts#L31-L82) · [`components/FilmDirectorView.tsx L2215–2228`](../../components/FilmDirectorView.tsx#L2215-L2228) · [`lib/narrativeScene3d.ts L124–144`](../../lib/narrativeScene3d.ts#L124-L144)

**Tests** · [`tests/zeroGpuVideo.test.ts`](../../tests/zeroGpuVideo.test.ts) · [`tests/narrativeScene3d.test.ts`](../../tests/narrativeScene3d.test.ts)

### 11 · Natürliche Körperbewegungen, Gestik und Gesichtsausdrücke.

**Teilweise** · [Vorgabe in Zeile 32](../../ZERO_MASTER_PLAN.md#L32)

Körperpose, Blick, Blinzeln und Reaktionen werden über die Zeit verändert.

**Noch offen** · Natürlichkeit von Mimik und Gestik bei freien Dialogen und Ganzkörperbewegungen fehlt in der Sichtprüfung.

**Code** · [`lib/narrativeScene3d.ts L284–303`](../../lib/narrativeScene3d.ts#L284-L303) · [`lib/actorFaceTrack.mjs L30–49`](../../lib/actorFaceTrack.mjs#L30-L49) · [`lib/actorMotionTrack.mjs L70–94`](../../lib/actorMotionTrack.mjs#L70-L94)

**Tests** · [`tests/narrativeFaceMotion.test.ts`](../../tests/narrativeFaceMotion.test.ts) · [`tests/advancedMotionMedia.test.mjs`](../../tests/advancedMotionMedia.test.mjs)

### 12 · Physikalisch glaubwürdige Bewegungen.

**Teilweise** · [Vorgabe in Zeile 33](../../ZERO_MASTER_PLAN.md#L33)

Die Gelenkberechnung begrenzt Reichweiten. Für definierte Aktionen gibt es Bodenkontakt und Fußpositionen.

**Noch offen** · Gewichtsverlagerung, Kollisionen und Kontakte für beliebige Figuren und Requisiten sind nicht durchgängig geprüft.

**Code** · [`lib/actorMotionTrack.mjs L95–114`](../../lib/actorMotionTrack.mjs#L95-L114) · [`lib/actorMotionTrack.mjs L138–161`](../../lib/actorMotionTrack.mjs#L138-L161) · [`lib/narrativeScene3d.ts L293–303`](../../lib/narrativeScene3d.ts#L293-L303)

**Tests** · [`tests/advancedMotionMedia.test.mjs`](../../tests/advancedMotionMedia.test.mjs) · [`tests/spatialStage.test.mjs`](../../tests/spatialStage.test.mjs)

### 13 · Dynamische Kameraführung und professionelle Bildkomposition.

**Teilweise** · [Vorgabe in Zeile 34](../../ZERO_MASTER_PLAN.md#L34)

Die Kamera bleibt im Dialog auf einer Seite der Achse. Auch bei verkürzten Sprechpausen folgt sie den beiden sichtbaren Rollen.

**Noch offen** · Die filmische Qualität der Komposition über freie Szenenfolgen braucht eine Sichtabnahme.

**Code** · [`src/zero/studio/dialogueCamera.ts L13–76`](../../src/zero/studio/dialogueCamera.ts#L13-L76) · [`lib/localVideoCompositor.ts L796–827`](../../lib/localVideoCompositor.ts#L796-L827) · [`lib/narrativeScene3d.ts L280–315`](../../lib/narrativeScene3d.ts#L280-L315)

**Tests** · [`tests/castFitClock.test.mjs`](../../tests/castFitClock.test.mjs) · [`tests/narrativeScene3d.test.ts`](../../tests/narrativeScene3d.test.ts)

### 14 · Filmische Beleuchtung und hochwertige visuelle Details.

**Teilweise** · [Vorgabe in Zeile 35](../../ZERO_MASTER_PLAN.md#L35)

Ort und Tageszeit steuern Lichtfarbe, Richtung, Schatten und Hintergrund.

**Noch offen** · Detailtreue, Materialien und konsistente Beleuchtung bei allen Stilen sind offen.

**Code** · [`lib/narrativeScene3d.ts L124–140`](../../lib/narrativeScene3d.ts#L124-L140) · [`lib/narrativeScene3d.ts L380–389`](../../lib/narrativeScene3d.ts#L380-L389) · [`lib/stageLandscape.ts L8–52`](../../lib/stageLandscape.ts#L8-L52)

**Tests** · [`tests/narrativeScene3d.test.ts`](../../tests/narrativeScene3d.test.ts)

### 15 · Automatische Bewegungs- und Kameraprompts.

**Erfüllt** · [Vorgabe in Zeile 36](../../ZERO_MASTER_PLAN.md#L36)

Die Regie ergänzt Kamerahinweise. Das Studio verbindet sie mit Bewegung, Ort und Referenz und schützt die erforderliche Anweisung vor Kürzung.

**Grenze** · Die geprüfte Funktion ist die Erstellung der Anweisungen. Das Ergebnis des Videomodells bleibt separat zu beurteilen.

**Code** · [`server.ts L3227–3237`](../../server.ts#L3227-L3237) · [`lib/directorMotionPrompt.ts L20–29`](../../lib/directorMotionPrompt.ts#L20-L29) · [`lib/directorMotionPrompt.ts L57–90`](../../lib/directorMotionPrompt.ts#L57-L90) · [`components/FilmDirectorView.tsx L1878–1889`](../../components/FilmDirectorView.tsx#L1878-L1889)

**Tests** · [`tests/sceneClipContinuity.test.ts`](../../tests/sceneClipContinuity.test.ts) · [`tests/filmDirectorProduction.test.ts`](../../tests/filmDirectorProduction.test.ts)

### 16 · Endframe-zu-Startframe-Kontinuität.

**Teilweise** · [Vorgabe in Zeile 37](../../ZERO_MASTER_PLAN.md#L37)

Bei gleicher Besetzung, gleichem Ort, gleicher Tageszeit und passendem Stil kann das letzte nutzbare Bild den nächsten Clip starten.

**Noch offen** · Der tatsächliche Bildanschluss über mehrere neu generierte Clips ist visuell unbestätigt.

**Code** · [`lib/sceneClipContinuity.ts L21–30`](../../lib/sceneClipContinuity.ts#L21-L30) · [`lib/sceneClipContinuity.ts L78–141`](../../lib/sceneClipContinuity.ts#L78-L141) · [`lib/directorClipReference.ts L245–269`](../../lib/directorClipReference.ts#L245-L269)

**Tests** · [`tests/sceneClipContinuity.test.ts`](../../tests/sceneClipContinuity.test.ts)

### 17 · Konsistente Figuren, Kleidung, Umgebungen und Perspektiven.

**Teilweise** · [Vorgabe in Zeile 38](../../ZERO_MASTER_PLAN.md#L38)

Figurenreferenzen, Kostümmerkmale und passende vorherige Einstellungen fließen ein. Zwei Testfolgen verwendeten dieselben Rollen.

**Noch offen** · Bei beliebigen Kamerawinkeln und Ortswechseln fehlt die Prüfung der tatsächlich gerenderten Bilder.

**Code** · [`lib/directorClipReference.ts L171–222`](../../lib/directorClipReference.ts#L171-L222) · [`lib/narrativeScene3d.ts L280–319`](../../lib/narrativeScene3d.ts#L280-L319) · [`lib/sceneClipContinuity.ts L21–40`](../../lib/sceneClipContinuity.ts#L21-L40)

**Tests** · [`tests/sceneClipContinuity.test.ts`](../../tests/sceneClipContinuity.test.ts) · [`tests/ensembleRenderer.test.mjs`](../../tests/ensembleRenderer.test.mjs)

### 18 · Automatische Szenenaufteilung entsprechend den Modellgrenzen.

**Erfüllt** · [Vorgabe in Zeile 39](../../ZERO_MASTER_PLAN.md#L39)

Die Planung bestimmt die Szenenzahl für den Clipmodus anhand der Zehn-Sekunden-Grenze. Schnittlängen und Bildraster werden nochmals geprüft.

**Grenze** · Die Freigabe gilt für den integrierten LTX-Modus. Unvereinbare feste Nutzervorgaben werden zurückgewiesen.

**Code** · [`server.ts L2999–3007`](../../server.ts#L2999-L3007) · [`server/filmDirectorProduction.ts L8–12`](../../server/filmDirectorProduction.ts#L8-L12) · [`lib/fullSceneProduction.ts L19–41`](../../lib/fullSceneProduction.ts#L19-L41)

**Tests** · [`tests/filmDirectorProduction.test.ts`](../../tests/filmDirectorProduction.test.ts) · [`tests/extendedLtxTimeline.test.ts`](../../tests/extendedLtxTimeline.test.ts) · [`tests/fullSceneProduction.test.mjs`](../../tests/fullSceneProduction.test.mjs)

### 19 · Intelligente Kombination verfügbarer kostenloser Video- und Animationsmodelle.

**Teilweise** · [Vorgabe in Zeile 40](../../ZERO_MASTER_PLAN.md#L40)

Normale und sprachgeführte Clips erhalten je nach Dialog und Referenz eigene Modellanforderungen.

**Noch offen** · Eine gemischte Produktion mit verifizierten kostenlosen Videomodellen und vollständiger Ausgabe steht aus.

**Code** · [`src/zero/intelligence/filmMediaRouter.ts L124–154`](../../src/zero/intelligence/filmMediaRouter.ts#L124-L154) · [`src/zero/intelligence/filmMediaRouter.ts L177–210`](../../src/zero/intelligence/filmMediaRouter.ts#L177-L210) · [`lib/directorModelRouter.ts L36–67`](../../lib/directorModelRouter.ts#L36-L67)

**Tests** · [`tests/newFilmVideoRoutes.test.mjs`](../../tests/newFilmVideoRoutes.test.mjs) · [`tests/directorModelRouter.test.ts`](../../tests/directorModelRouter.test.ts)

## Abschnitt 4 · Stimmen

### 20 · Natürlich klingende deutsche Stimmen.

**Teilweise** · [Vorgabe in Zeile 48](../../ZERO_MASTER_PLAN.md#L48)

Es gibt deutsche Sprachwege für Piper und Qwen und einen lokalen synthetischen Sprecher. Die neuen Testfolgen nutzen eSpeak.

**Noch offen** · Natürlichkeit und Verständlichkeit in mehreren neuen deutschen Szenen brauchen eine Hörabnahme.

**Code** · [`lib/devicePiper.ts L115–126`](../../lib/devicePiper.ts#L115-L126) · [`lib/zeroGpuVoice.ts L30–58`](../../lib/zeroGpuVoice.ts#L30-L58) · [`lib/localNarration.ts L49–80`](../../lib/localNarration.ts#L49-L80)

**Tests** · [`tests/zeroGpuVoice.test.ts`](../../tests/zeroGpuVoice.test.ts) · [`tests/localNarration.test.ts`](../../tests/localNarration.test.ts)

### 21 · Individuelle Stimmen für Erzähler und sämtliche Figuren.

**Teilweise** · [Vorgabe in Zeile 49](../../ZERO_MASTER_PLAN.md#L49)

Der lokale Modus trennt den Erzähler und bis zu zehn Figuren. In drei Folgen über zwei Staffeln blieben alle drei Stimmen ihren Rollen zugeordnet.

**Noch offen** · Die übrigen Sprachmodelle verfügen über unterschiedliche Stimmenvorräte. Eine eigene Stimme je Rolle ist nicht für jede Besetzung gesichert.

**Code** · [`src/zero/memory/localCast.ts L30–56`](../../src/zero/memory/localCast.ts#L30-L56) · [`src/zero/memory/directorCastVoices.ts L12–66`](../../src/zero/memory/directorCastVoices.ts#L12-L66) · [`server.ts L3173–3192`](../../server.ts#L3173-L3192)

**Tests** · [`tests/localCastProduction.test.ts`](../../tests/localCastProduction.test.ts) · [`tests/directorCastVoices.test.mjs`](../../tests/directorCastVoices.test.mjs)

### 22 · Tiefe, düstere Erzählerstimmen für geeignete Genres.

**Teilweise** · [Vorgabe in Zeile 50](../../ZERO_MASTER_PLAN.md#L50)

Bei Mystery und Thriller gibt es dunkle Erzählvorgaben. Der Prüfer warnt vor auffällig hoher Grundfrequenz.

**Noch offen** · Ob die erzeugte Stimme wirklich tief und genretypisch klingt, ist unbestätigt.

**Code** · [`lib/narratorDirection.ts L80–103`](../../lib/narratorDirection.ts#L80-L103) · [`lib/narratorRegisterReview.ts L55–63`](../../lib/narratorRegisterReview.ts#L55-L63)

**Tests** · [`tests/narratorRegisterReview.test.mjs`](../../tests/narratorRegisterReview.test.mjs) · [`tests/narratorLineDirection.test.ts`](../../tests/narratorLineDirection.test.ts)

### 23 · Emotionale Betonung, Flüstern, Angst, Trauer, Wut, Aufregung und Spannung.

**Teilweise** · [Vorgabe in Zeile 51](../../ZERO_MASTER_PLAN.md#L51)

Anweisungen wie leise, dringend und traurig steuern Tempo, Tonhöhe oder den Stiltext der Synthese.

**Noch offen** · Für Flüstern und die gesamte Gefühlspalette fehlt ein hörbarer Vergleich derselben Rolle.

**Code** · [`lib/narratorDirection.ts L133–156`](../../lib/narratorDirection.ts#L133-L156) · [`src/zero/memory/localCast.ts L80–88`](../../src/zero/memory/localCast.ts#L80-L88) · [`lib/zeroGpuVoice.ts L51–59`](../../lib/zeroGpuVoice.ts#L51-L59)

**Tests** · [`tests/castDialogueDirection.test.mjs`](../../tests/castDialogueDirection.test.mjs) · [`tests/voicePerformance.test.ts`](../../tests/voicePerformance.test.ts)

### 24 · Dynamische Lautstärke und natürliche Sprechgeschwindigkeit.

**Teilweise** · [Vorgabe in Zeile 52](../../ZERO_MASTER_PLAN.md#L52)

Der Mix verändert Lautstärkeverläufe und begrenzt die notwendige Beschleunigung langer Dialoge.

**Noch offen** · Die natürliche Sprechgeschwindigkeit muss an unterschiedlichen Stimmen und Textlängen gehört werden.

**Code** · [`lib/voicePerformance.ts L5–28`](../../lib/voicePerformance.ts#L5-L28) · [`lib/voicePerformance.ts L43–73`](../../lib/voicePerformance.ts#L43-L73) · [`lib/voiceScenePlanning.ts L65–85`](../../lib/voiceScenePlanning.ts#L65-L85)

**Tests** · [`tests/voicePerformance.test.ts`](../../tests/voicePerformance.test.ts) · [`tests/voiceScenePlanning.test.ts`](../../tests/voiceScenePlanning.test.ts)

### 25 · Automatische Sprachregie entsprechend der Handlung.

**Erfüllt** · [Vorgabe in Zeile 53](../../ZERO_MASTER_PLAN.md#L53)

Szenenhandlung, Genre und einzelne Dialoghinweise bestimmen automatisch die Regie. Textbezogene Anweisungen haben Vorrang.

**Grenze** · Geprüft ist die Auswahl der Regie. Die Wirkung der Stimme gehört zu 20 bis 24.

**Code** · [`lib/narratorDirection.ts L80–126`](../../lib/narratorDirection.ts#L80-L126) · [`lib/narratorDirection.ts L142–156`](../../lib/narratorDirection.ts#L142-L156) · [`server.ts L3184–3197`](../../server.ts#L3184-L3197)

**Tests** · [`tests/narratorLineDirection.test.ts`](../../tests/narratorLineDirection.test.ts) · [`tests/castDialogueDirection.test.mjs`](../../tests/castDialogueDirection.test.mjs)

### 26 · Durchgängige Sprachausgabe ohne unbeabsichtigte Lücken.

**Teilweise** · [Vorgabe in Zeile 54](../../ZERO_MASTER_PLAN.md#L54)

In drei 80-Sekunden-Filmen waren 36 von 36 Sprechabschnitten messbar. Die größte ermittelte Zeitverschiebung betrug 0 ms.

**Noch offen** · Die lückenlose Wiedergabe über beliebige lange Projekte und Wiederaufnahmen ist offen.

**Code** · [`lib/filmCastAudio.ts L123–168`](../../lib/filmCastAudio.ts#L123-L168) · [`lib/voiceScenePlanning.ts L53–110`](../../lib/voiceScenePlanning.ts#L53-L110) · [`lib/castDialogueGap.mjs L21–35`](../../lib/castDialogueGap.mjs#L21-L35)

**Tests** · [`tests/castTimeline.test.mjs`](../../tests/castTimeline.test.mjs) · [`tests/voiceScenePlanning.test.ts`](../../tests/voiceScenePlanning.test.ts) · [`tests/filmVoiceResume.test.ts`](../../tests/filmVoiceResume.test.ts)

### 27 · Natürliche Aussprache und Dialogübergänge.

**Teilweise** · [Vorgabe in Zeile 55](../../ZERO_MASTER_PLAN.md#L55)

Explizite deutsche Uhrzeiten werden für die Sprache aufbereitet. Sprecherwechsel, Satzzeichen und Regie beeinflussen die Pausen.

**Noch offen** · Die Aussprache von Eigennamen, Fremdwörtern und komplexen Dialogen braucht eine Hörprüfung.

**Code** · [`lib/sceneSpeech.ts L49–69`](../../lib/sceneSpeech.ts#L49-L69) · [`lib/castDialogueGap.mjs L21–35`](../../lib/castDialogueGap.mjs#L21-L35)

**Tests** · [`tests/sceneSpeech.test.ts`](../../tests/sceneSpeech.test.ts) · [`tests/castDialogueGap.test.mjs`](../../tests/castDialogueGap.test.mjs)

### 28 · Vermeidung stummer, abgeschnittener, verzerrter oder monotoner Aufnahmen.

**Teilweise** · [Vorgabe in Zeile 56](../../ZERO_MASTER_PLAN.md#L56)

Der Mix erkennt stumme und unbrauchbare Signale, bewertet Spitzen und korrigiert Pegel.

**Noch offen** · Abgeschnittene Wörter, störende Verzerrungen und Monotonie lassen sich durch diese Messungen nicht sicher ausschließen.

**Code** · [`lib/voicePcmQuality.ts L11–35`](../../lib/voicePcmQuality.ts#L11-L35) · [`lib/filmCastAudio.ts L128–157`](../../lib/filmCastAudio.ts#L128-L157) · [`lib/voiceLevelCorrection.ts L40–80`](../../lib/voiceLevelCorrection.ts#L40-L80)

**Tests** · [`tests/castLoudness.test.mjs`](../../tests/castLoudness.test.mjs) · [`tests/voiceLevelCorrection.test.mjs`](../../tests/voiceLevelCorrection.test.mjs) · [`tests/filmCastAudio.test.ts`](../../tests/filmCastAudio.test.ts)

### 29 · Automatische kostenlose Sprachmodellwahl.

**Erfüllt** · [Vorgabe in Zeile 57](../../ZERO_MASTER_PLAN.md#L57)

AUTO prüft lokale Stimmen und freigegebene Mehrstimmenwege. Es wählt nur eine zulässige Route und stoppt bei fehlender Eignung.

**Grenze** · Die Entscheidungslogik ist erfüllt. Die aktuelle Verfügbarkeit einzelner Modelle bleibt separat zu prüfen.

**Code** · [`lib/intelligentModelRouter.ts L25–36`](../../lib/intelligentModelRouter.ts#L25-L36) · [`src/zero/intelligence/filmMediaRouter.ts L51–99`](../../src/zero/intelligence/filmMediaRouter.ts#L51-L99) · [`components/FilmDirectorView.tsx L1226–1249`](../../components/FilmDirectorView.tsx#L1226-L1249)

**Tests** · [`tests/voiceModelSelection.test.ts`](../../tests/voiceModelSelection.test.ts) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs)

### 30 · Permanente Speicherung und Wiederverwendung fertiger Aufnahmen.

**Erfüllt** · [Vorgabe in Zeile 58](../../ZERO_MASTER_PLAN.md#L58)

Gespeicherte Takes sind an Text, Stimme und Rolle gebunden. Beim Fortsetzen prüft ZERO die Aufnahme und verwendet passende Archivdaten erneut.

Im lokalen Dialogeditor bleiben bis zu drei Sprachaufnahmen pro Zeile gespeichert. Dialogbücher, Serienmappen und Gerätefassungen enthalten die Aufnahmen im Original. [Dialogarchiv](../../src/zero/studio/paperDialogueProject.ts)

**Grenze** · Gilt für erfolgreich gespeicherte Aufnahmen innerhalb der Projektgrenzen. Ein abgelehnter Speichervorgang erzeugt keine Garantie.

**Code** · [`server/localCastArchive.ts L53–91`](../../server/localCastArchive.ts#L53-L91) · [`lib/localCastProduction.ts L27–62`](../../lib/localCastProduction.ts#L27-L62) · [`server.ts L3193–3207`](../../server.ts#L3193-L3207) · [`lib/voiceCheckpoint.ts L46–72`](../../lib/voiceCheckpoint.ts#L46-L72)

**Tests** · [`tests/localCastProduction.test.ts`](../../tests/localCastProduction.test.ts) · [`tests/archiveVoiceIntegration.test.ts`](../../tests/archiveVoiceIntegration.test.ts) · [`tests/voiceCheckpoint.test.ts`](../../tests/voiceCheckpoint.test.ts)

## Abschnitt 5 · Figuren und Lippenbewegung

### 31 · Automatische Zuordnung von Figuren, Stimmen und Dialogaufnahmen.

**Erfüllt** · [Vorgabe in Zeile 64](../../ZERO_MASTER_PLAN.md#L64)

Die Rollenliste ordnet Sprecher und sichtbare Figuren getrennt zu. Beim Speichern werden Text, Sprecher, Aufnahme und Prüfsumme abgeglichen.

**Grenze** · Bei uneindeutiger Zuordnung stoppt die Verarbeitung. Die Funktion erfindet keine Rolle.

**Code** · [`server/offlineRoleDirection.ts L50–73`](../../server/offlineRoleDirection.ts#L50-L73) · [`server/localCastArchive.ts L71–94`](../../server/localCastArchive.ts#L71-L94) · [`lib/directorVoiceTools.ts L89–113`](../../lib/directorVoiceTools.ts#L89-L113)

**Tests** · [`tests/offlineRoleDirection.test.ts`](../../tests/offlineRoleDirection.test.ts) · [`tests/localCastProduction.test.ts`](../../tests/localCastProduction.test.ts) · [`tests/directorVoiceTools.test.ts`](../../tests/directorVoiceTools.test.ts)

### 32 · Audiogesteuerte Figurenanimation.

**Erfüllt** · [Vorgabe in Zeile 65](../../ZERO_MASTER_PLAN.md#L65)

Die Stimme steuert die Mundöffnung der sichtbaren Figur. Bei unklarer Zuordnung oder Stille bleibt der Mund geschlossen.

**Grenze** · Belegt für die lokalen Ein- und Zweifiguren-Szenen mit geprüfter Zeitspur.

**Code** · [`lib/castActorFrames.mjs L16–72`](../../lib/castActorFrames.mjs#L16-L72) · [`lib/localVideoCompositor.ts L797–827`](../../lib/localVideoCompositor.ts#L797-L827) · [`lib/narrativeScene3d.ts L284–293`](../../lib/narrativeScene3d.ts#L284-L293)

**Tests** · [`tests/castActorFrames.test.mjs`](../../tests/castActorFrames.test.mjs) · [`tests/ensembleRenderer.test.mjs`](../../tests/ensembleRenderer.test.mjs) · [`tests/castFitClock.test.mjs`](../../tests/castFitClock.test.mjs)

### 33 · Lippensynchronisation anhand vollständiger Sprachaufnahmen.

**Teilweise** · [Vorgabe in Zeile 66](../../ZERO_MASTER_PLAN.md#L66)

ZERO verteilt geschätzte Mundformen über die gemessenen Sprechzeiten der jeweiligen Rolle. Stille stoppt den Fortschritt.

Die gewählte Aufnahme bestimmt die Mundbewegung der Dialogzeile. Individuelle Bildkorrekturen wandern beim Wechsel mit der jeweiligen Aufnahme ins Archiv. [Dialogplanung](../../src/zero/studio/paperDialogue.ts)

**Noch offen** · Der Text liefert Schätzwerte. Exakte Lautgrenzen und die sichtbare Synchronität im fertigen Bild sind offen.

**Code** · [`lib/dialogueVisemes.ts L28–117`](../../lib/dialogueVisemes.ts#L28-L117) · [`lib/castActorFrames.mjs L16–66`](../../lib/castActorFrames.mjs#L16-L66) · [`lib/localVideoCompositor.ts L797–826`](../../lib/localVideoCompositor.ts#L797-L826) · [`src/zero/compiler/lipSyncPlan.ts L32–72`](../../src/zero/compiler/lipSyncPlan.ts#L32-L72)

**Tests** · [`tests/dialogueVisemes.test.mjs`](../../tests/dialogueVisemes.test.mjs) · [`tests/castFitClock.test.mjs`](../../tests/castFitClock.test.mjs) · [`tests/directorSpeechShot.test.mjs`](../../tests/directorSpeechShot.test.mjs)

### 34 · Emotionale Gesichtsausdrücke und natürliche Mundbewegungen.

**Teilweise** · [Vorgabe in Zeile 67](../../ZERO_MASTER_PLAN.md#L67)

Blick, Brauen und Blinzeln ergänzen wechselnde Mundbreiten und Öffnungen.

**Noch offen** · Natürliche Artikulation und erkennbare Emotionen über längere Einstellungen sind offen.

**Code** · [`lib/actorFaceTrack.mjs L8–49`](../../lib/actorFaceTrack.mjs#L8-L49) · [`lib/narrativeScene3d.ts L363–375`](../../lib/narrativeScene3d.ts#L363-L375)

**Tests** · [`tests/narrativeFaceMotion.test.ts`](../../tests/narrativeFaceMotion.test.ts) · [`tests/dialogueVisemes.test.mjs`](../../tests/dialogueVisemes.test.mjs)

### 35 · Konsistentes Aussehen über sämtliche Szenen und Episoden.

**Teilweise** · [Vorgabe in Zeile 68](../../ZERO_MASTER_PLAN.md#L68)

Die drei Testfolgen behalten die Figurenkennungen. Gespeicherte Erscheinungsmerkmale und Rollenanker fließen in die Bildgestaltung ein.

**Noch offen** · Es fehlt der Bildvergleich über beliebige Perspektiven, Staffeln und generierte Clips.

**Code** · [`src/zero/memory/directorCastAnchors.mjs L30–64`](../../src/zero/memory/directorCastAnchors.mjs#L30-L64) · [`lib/narrativeScene3d.ts L284–319`](../../lib/narrativeScene3d.ts#L284-L319)

**Tests** · [`tests/directorCastAnchorsIntegration.test.mjs`](../../tests/directorCastAnchorsIntegration.test.mjs) · [`tests/narrativeScene3d.test.ts`](../../tests/narrativeScene3d.test.ts)

### 36 · Intelligente Planung von Mehrpersonendialogen.

**Erfüllt** · [Vorgabe in Zeile 69](../../ZERO_MASTER_PLAN.md#L69)

ZERO plant benannte Dialoge, sichtbare und unsichtbare Sprecher sowie Pausen beim Rollenwechsel. Drei Stimmen wurden gemeinsam exportiert.

**Grenze** · Geprüft sind nacheinander gesprochene Zeilen im unterstützten Szenenrahmen.

**Code** · [`server/offlineRoleDirection.ts L50–73`](../../server/offlineRoleDirection.ts#L50-L73) · [`lib/castDialogueGap.mjs L21–39`](../../lib/castDialogueGap.mjs#L21-L39) · [`lib/filmCastAudio.ts L81–118`](../../lib/filmCastAudio.ts#L81-L118)

**Tests** · [`tests/offlineRoleDirection.test.ts`](../../tests/offlineRoleDirection.test.ts) · [`tests/castDialogueDirection.test.mjs`](../../tests/castDialogueDirection.test.mjs) · [`tests/castDialogueGap.test.mjs`](../../tests/castDialogueGap.test.mjs)

### 37 · Passende Perspektivwechsel zwischen sprechenden Figuren.

**Erfüllt** · vorher Teilweise · [Vorgabe in Zeile 70](../../ZERO_MASTER_PLAN.md#L70)

In beiden Testläufen erkannte die Kamera in allen 48 Szenenvarianten beide Sprecherfenster, auch bei zeitlich angepassten Aufnahmen.

**Grenze** · Geprüft für den lokalen Dialog zweier sichtbarer Figuren. Bei kurzer, fremder oder unsicherer Sprache bleibt die gemeinsame Ansicht.

**Code** · [`src/zero/studio/dialogueCamera.ts L13–76`](../../src/zero/studio/dialogueCamera.ts#L13-L76) · [`lib/castTimeline.mjs L82–147`](../../lib/castTimeline.mjs#L82-L147) · [`lib/localVideoCompositor.ts L802–823`](../../lib/localVideoCompositor.ts#L802-L823)

**Tests** · [`tests/castFitClock.test.mjs`](../../tests/castFitClock.test.mjs) · [`tests/narrativeScene3d.test.ts`](../../tests/narrativeScene3d.test.ts)

### 38 · Prüfung von Audio- und Videodauer sowie Sprecherzuordnung.

**Erfüllt** · [Vorgabe in Zeile 71](../../ZERO_MASTER_PLAN.md#L71)

Vor dem Export werden Rollensignatur, hörbare Zeitfenster und die benötigten Bild- und Clipdauern abgeglichen.

**Grenze** · Der technische Abgleich erfasst keine Lippenstellung im Ergebnisbild.

**Code** · [`lib/directorVoiceTools.ts L89–129`](../../lib/directorVoiceTools.ts#L89-L129) · [`lib/directorVoiceTools.ts L146–178`](../../lib/directorVoiceTools.ts#L146-L178) · [`lib/fullSceneProduction.ts L46–57`](../../lib/fullSceneProduction.ts#L46-L57)

**Tests** · [`tests/directorVoiceTools.test.ts`](../../tests/directorVoiceTools.test.ts) · [`tests/fullSceneProduction.test.mjs`](../../tests/fullSceneProduction.test.mjs)

### 39 · Verwendung persistenter Charakterreferenzen.

**Erfüllt** · [Vorgabe in Zeile 72](../../ZERO_MASTER_PLAN.md#L72)

Gespeicherte Porträts, passende Archivbilder und sortierte Gruppenreferenzen stehen dem Director erneut zur Verfügung.

**Grenze** · Die Wiederverwendung ist geprüft. Die optische Übereinstimmung des Ergebnisses gehört zu Punkt 35.

**Code** · [`lib/directorClipReference.ts L171–228`](../../lib/directorClipReference.ts#L171-L228) · [`lib/directorClipReference.ts L245–319`](../../lib/directorClipReference.ts#L245-L319) · [`components/FilmDirectorView.tsx L2082–2095`](../../components/FilmDirectorView.tsx#L2082-L2095)

**Tests** · [`tests/sceneClipContinuity.test.ts`](../../tests/sceneClipContinuity.test.ts) · [`tests/directorPortraitIdentity.test.ts`](../../tests/directorPortraitIdentity.test.ts)

## Abschnitt 6 · Ton und Musik

### 40 · Handlungsspezifische Hintergrundmusik.

**Teilweise** · [Vorgabe in Zeile 80](../../ZERO_MASTER_PLAN.md#L80)

Mit der Regiezeile „Filmmusik: Auto“ wählt die lokale Musikplanung Stimmung und Tempo aus der Idee. Bestätigte Audiodaten gelangen in den Mix.

**Noch offen** · Ein kurzes wiederholtes Thema reagiert noch nicht dynamisch auf jeden Wendepunkt.

**Code** · [`src/zero/studio/directorScore.ts L11–35`](../../src/zero/studio/directorScore.ts#L11-L35) · [`lib/localMusicPlan.ts L16–51`](../../lib/localMusicPlan.ts#L16-L51) · [`lib/directorScore.ts L47–76`](../../lib/directorScore.ts#L47-L76)

**Tests** · [`tests/studioMusic.test.ts`](../../tests/studioMusic.test.ts) · [`tests/projectSoundtrack.test.ts`](../../tests/projectSoundtrack.test.ts)

### 41 · Atmosphärische Umgebungsgeräusche.

**Erfüllt** · [Vorgabe in Zeile 81](../../ZERO_MASTER_PLAN.md#L81)

Regen und Wind laufen als überblendete Geräuschschleifen auch über Szenengrenzen. Zeitfenster und Stille beenden sie gezielt.

**Grenze** · Erfüllt für die beiden eingebauten Atmosphären.

**Code** · [`lib/sceneSound.ts L138–191`](../../lib/sceneSound.ts#L138-L191) · [`lib/localVideoCompositor.ts L839–892`](../../lib/localVideoCompositor.ts#L839-L892)

**Tests** · [`tests/sceneSound.test.ts`](../../tests/sceneSound.test.ts)

### 42 · Schritte, Regen, Wind, Türen, Herzschlag und Spannungseffekte.

**Erfüllt** · [Vorgabe in Zeile 82](../../ZERO_MASTER_PLAN.md#L82)

Zeitmarken steuern lokale Effekte. In der dritten Folge endet die Regenanweisung bei Sekunde fünf und die Filmlänge bleibt bei 80 Sekunden.

**Grenze** · Spannung entsteht über Herzklopfen, Donner und Akzente. Der Höreindruck ist eine eigene Abnahme.

**Code** · [`lib/sceneSound.ts L30–45`](../../lib/sceneSound.ts#L30-L45) · [`lib/sceneSound.ts L93–130`](../../lib/sceneSound.ts#L93-L130) · [`lib/productionSpecification.ts L40–63`](../../lib/productionSpecification.ts#L40-L63) · [`server/offlineFilmDraft.ts L152–174`](../../server/offlineFilmDraft.ts#L152-L174)

**Tests** · [`tests/sceneSound.test.ts`](../../tests/sceneSound.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts) · [`tests/offlineFilmDraft.test.ts`](../../tests/offlineFilmDraft.test.ts)

### 43 · Individuelle Geräusche entsprechend Umgebung und Handlung.

**Teilweise** · [Vorgabe in Zeile 83](../../ZERO_MASTER_PLAN.md#L83)

Der Tonplan erkennt benannte Ereignisse, Richtung, Verneinung und Zeitangaben je Szene.

**Noch offen** · Auf neun Typen und acht Einsätze je Szene begrenzt. Freie Geräusche für neue Umgebungen fehlen.

**Code** · [`lib/sceneSound.ts L47–80`](../../lib/sceneSound.ts#L47-L80) · [`lib/sceneSound.ts L93–130`](../../lib/sceneSound.ts#L93-L130) · [`lib/localVideoCompositor.ts L843–892`](../../lib/localVideoCompositor.ts#L843-L892)

**Tests** · [`tests/sceneSound.test.ts`](../../tests/sceneSound.test.ts)

### 44 · Automatische zeitliche Zuordnung sämtlicher Audioelemente.

**Teilweise** · [Vorgabe in Zeile 84](../../ZERO_MASTER_PLAN.md#L84)

Der Schnitt ordnet Geräusche und Sprache Szenen zu. Eigene Zeitangaben in Ton- und Dialogzeilen verändern die Filmvorgaben nicht.

**Noch offen** · Eine nicht beschriebene Bewegung im Bild löst noch keinen bildgenauen Ton aus.

**Code** · [`lib/localVideoCompositor.ts L777–802`](../../lib/localVideoCompositor.ts#L777-L802) · [`lib/localVideoCompositor.ts L881–913`](../../lib/localVideoCompositor.ts#L881-L913) · [`lib/sceneSound.ts L93–130`](../../lib/sceneSound.ts#L93-L130) · [`lib/productionSpecification.ts L40–63`](../../lib/productionSpecification.ts#L40-L63)

**Tests** · [`tests/sceneSound.test.ts`](../../tests/sceneSound.test.ts) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts) · [`tests/videoAudioMix.test.ts`](../../tests/videoAudioMix.test.ts) · [`tests/productionTimelineIntegration.test.ts`](../../tests/productionTimelineIntegration.test.ts)

### 45 · Dynamischer professioneller Audiomix.

**Teilweise** · [Vorgabe in Zeile 85](../../ZERO_MASTER_PLAN.md#L85)

Verstärkungskurven, Sprachkorrektur und eine gemeinsame Spitzenreserve berücksichtigen überlagerte Spuren.

**Noch offen** · Für professionelle Mischqualität fehlen unabhängige Messungen und Hörabnahmen am fertigen Film.

**Code** · [`lib/localVideoCompositor.ts L901–913`](../../lib/localVideoCompositor.ts#L901-L913) · [`lib/voiceLevelCorrection.ts L40–94`](../../lib/voiceLevelCorrection.ts#L40-L94) · [`lib/masterAudioHeadroom.ts L47–82`](../../lib/masterAudioHeadroom.ts#L47-L82)

**Tests** · [`tests/masterAudioHeadroom.test.mjs`](../../tests/masterAudioHeadroom.test.mjs) · [`tests/voiceLevelCorrection.test.mjs`](../../tests/voiceLevelCorrection.test.mjs) · [`tests/castLoudness.test.mjs`](../../tests/castLoudness.test.mjs)

### 46 · Automatisches Ducking und Dialogpriorität.

**Erfüllt** · [Vorgabe in Zeile 86](../../ZERO_MASTER_PLAN.md#L86)

Gemessene Sprachintervalle senken Musik und Effekte automatisch ab. In belegten Sprechpausen fährt die Lautstärke wieder hoch.

**Grenze** · Getestet auch für überlappende Rampen und Filmgrenzen.

**Code** · [`lib/videoAudioMix.ts L200–257`](../../lib/videoAudioMix.ts#L200-L257) · [`lib/videoAudioEnvelope.ts L6–56`](../../lib/videoAudioEnvelope.ts#L6-L56) · [`lib/localVideoCompositor.ts L839–843`](../../lib/localVideoCompositor.ts#L839-L843) · [`lib/localVideoCompositor.ts L892–903`](../../lib/localVideoCompositor.ts#L892-L903)

**Tests** · [`tests/speechDuckSpans.test.mjs`](../../tests/speechDuckSpans.test.mjs) · [`tests/videoAudioEnvelope.test.ts`](../../tests/videoAudioEnvelope.test.ts)

### 47 · Lautheitsnormalisierung und Übersteuerungsschutz.

**Teilweise** · [Vorgabe in Zeile 87](../../ZERO_MASTER_PLAN.md#L87)

Rollenpegel werden angeglichen. Der Export schätzt gemeinsame Spitzen und senkt bei Bedarf alle Spuren ab.

**Noch offen** · Eine vollständige Loudness-Normierung mit gemessener Ziellautheit und True Peak im kodierten Ergebnis ist nicht belegt.

**Code** · [`lib/castLoudness.mjs L3–46`](../../lib/castLoudness.mjs#L3-L46) · [`lib/masterAudioHeadroom.ts L47–82`](../../lib/masterAudioHeadroom.ts#L47-L82) · [`lib/localVideoCompositor.ts L903–913`](../../lib/localVideoCompositor.ts#L903-L913)

**Tests** · [`tests/castLoudness.test.mjs`](../../tests/castLoudness.test.mjs) · [`tests/masterAudioHeadroom.test.mjs`](../../tests/masterAudioHeadroom.test.mjs) · [`tests/voiceLevelCorrection.test.mjs`](../../tests/voiceLevelCorrection.test.mjs)

### 48 · Synchronisation von Sprache, Musik, Geräuschen, Video und Untertiteln.

**Teilweise** · [Vorgabe in Zeile 88](../../ZERO_MASTER_PLAN.md#L88)

Bildraster, Audioeinsätze, Sprechfenster und Untertitel nutzen denselben Szenenplan. Pausen korrigieren Textwechsel.

**Noch offen** · Die Wortgrenzen bleiben geschätzt. Den Gleichlauf des gesamten Mixes über 20 Minuten auf einem iPhone nachweisen.

**Code** · [`lib/localVideoCompositor.ts L781–799`](../../lib/localVideoCompositor.ts#L781-L799) · [`lib/localVideoCompositor.ts L942–954`](../../lib/localVideoCompositor.ts#L942-L954) · [`lib/videoSubtitles.ts L28–96`](../../lib/videoSubtitles.ts#L28-L96)

**Tests** · [`tests/productionTimelineIntegration.test.ts`](../../tests/productionTimelineIntegration.test.ts) · [`tests/videoSubtitles.test.ts`](../../tests/videoSubtitles.test.ts) · [`tests/captionPauseSnap.test.mjs`](../../tests/captionPauseSnap.test.mjs) · [`tests/videoAudioEnvelope.test.ts`](../../tests/videoAudioEnvelope.test.ts)

## Abschnitt 7 · Serien und Kontinuität

### 49 · Serien, Staffeln, Episoden, Szenen und Takes.

**Teilweise** · [Vorgabe in Zeile 96](../../ZERO_MASTER_PLAN.md#L96)

Staffel und Folge sind im Plan eigene Felder. Projekte öffnen sich über ihre Folge. Die Regie führt Szenenfassungen und Rollenaufnahmen.

**Noch offen** · Die Staffel hat noch keinen eigenen Bereich zur Verwaltung aller Takes. Ältere Projekte nutzen Nummern im Text.

**Code** · [`src/zero/memory/seriesPlan.ts L100–149`](../../src/zero/memory/seriesPlan.ts#L100-L149) · [`src/zero/workspace/SeriesPlanPanel.tsx L118–177`](../../src/zero/workspace/SeriesPlanPanel.tsx#L118-L177) · [`server/filmDirection.ts L209–231`](../../server/filmDirection.ts#L209-L231) · [`src/zero/memory/roleTakeIdentity.ts L38–61`](../../src/zero/memory/roleTakeIdentity.ts#L38-L61)

**Tests** · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts) · [`tests/roleTakeIdentity.test.ts`](../../tests/roleTakeIdentity.test.ts)

### 50 · Permanentes Seriengedächtnis.

**Erfüllt** · vorher Teilweise · [Vorgabe in Zeile 97](../../ZERO_MASTER_PLAN.md#L97)

Die Serie speichert Wissen, Ereignisse und Szenenfassungen. Alle 122 Projektverknüpfungen und Fassungen überstanden den Neon-Rücklesetest und lokale PostgreSQL-Neustarts.

**Grenze** · Gilt für gespeicherte Serien. Die Regie erhält einen Auszug. Vollständigkeit des produktiven Medienarchivs wird hier separat behandelt.

**Code** · [`src/routes/continuity.ts L83–118`](../../src/routes/continuity.ts#L83-L118) · [`server/filmDirection.ts L177–199`](../../server/filmDirection.ts#L177-L199) · [`server/filmDirection.ts L209–232`](../../server/filmDirection.ts#L209-L232) · [`server/persistence.ts L145–245`](../../server/persistence.ts#L145-L245)

**Tests** · [`tests/continuityRoutes.test.ts`](../../tests/continuityRoutes.test.ts) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts) · [`tests/directorContinuityMemory.test.ts`](../../tests/directorContinuityMemory.test.ts) · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts)

### 51 · Langfristige Handlungsplanung.

**Teilweise** · vorher Offen · [Vorgabe in Zeile 98](../../ZERO_MASTER_PLAN.md#L98)

Bis zu 24 Handlungsbögen verbinden Auslöser, Wendepunkt und Auflösung über Staffeln. Der Plan ist als kleine Datei übertragbar.

**Noch offen** · Ein Mensch legt die Wendepunkte fest und bestätigt die nächste Folge. Eine eigenständige Planung beliebiger Langzeitgeschichten fehlt.

**Code** · [`src/zero/memory/seriesPlan.ts L34–98`](../../src/zero/memory/seriesPlan.ts#L34-L98) · [`src/zero/memory/seriesPlan.ts L100–182`](../../src/zero/memory/seriesPlan.ts#L100-L182) · [`src/zero/workspace/SeriesPlanPanel.tsx L63–175`](../../src/zero/workspace/SeriesPlanPanel.tsx#L63-L175) · [`src/routes/continuity.ts L84–104`](../../src/routes/continuity.ts#L84-L104)

**Tests** · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs) · [`tests/continuityRoutes.test.ts`](../../tests/continuityRoutes.test.ts)

### 52 · Charakterentwicklung und Beziehungen.

**Teilweise** · [Vorgabe in Zeile 99](../../ZERO_MASTER_PLAN.md#L99)

Figurenbögen sammeln Auftritte, Wissen und Emotionshinweise. Beziehungen können gespeichert und dramaturgisch ausgewertet werden.

**Noch offen** · Eine nachvollziehbare automatische Weiterentwicklung jeder Beziehung über Staffeln fehlt.

**Code** · [`server/storySupervisor.ts L151–214`](../../server/storySupervisor.ts#L151-L214) · [`src/routes/continuity.ts L136–138`](../../src/routes/continuity.ts#L136-L138) · [`server/storySupervisorAI.ts L70–95`](../../server/storySupervisorAI.ts#L70-L95)

**Tests** · [`tests/storySupervisor.test.ts`](../../tests/storySupervisor.test.ts) · [`tests/storySupervisorAI.test.ts`](../../tests/storySupervisorAI.test.ts) · [`tests/continuityRoutes.test.ts`](../../tests/continuityRoutes.test.ts)

### 53 · Konsistente Figuren, Kleidung, Stimmen und Orte.

**Teilweise** · [Vorgabe in Zeile 100](../../ZERO_MASTER_PLAN.md#L100)

Mara und Leif behalten ihre Kennungen und Stimmen über drei Folgen. Die Regie nutzt gespeicherte Figurenmerkmale und wiederkehrende Orte.

**Noch offen** · Keine umfassende Sicht- und Hörprüfung von Kostüm, Stimme und Schauplatz über beliebige Folgen.

**Code** · [`src/zero/memory/directorCastVoices.ts L12–77`](../../src/zero/memory/directorCastVoices.ts#L12-L77) · [`server/directorContinuityMemory.ts L46–102`](../../server/directorContinuityMemory.ts#L46-L102) · [`server/filmDirection.ts L187–197`](../../server/filmDirection.ts#L187-L197) · [`src/zero/memory/directorCastAnchors.mjs L30–64`](../../src/zero/memory/directorCastAnchors.mjs#L30-L64)

**Tests** · [`tests/directorCastVoices.test.mjs`](../../tests/directorCastVoices.test.mjs) · [`tests/directorCastAnchorsIntegration.test.mjs`](../../tests/directorCastAnchorsIntegration.test.mjs) · [`tests/directorContinuityMemory.test.ts`](../../tests/directorContinuityMemory.test.ts)

### 54 · Chronologische Ereignisverwaltung.

**Erfüllt** · [Vorgabe in Zeile 101](../../ZERO_MASTER_PLAN.md#L101)

Ereignisse werden mit Zeitpunkt erfasst, geändert und chronologisch in die Serienregie übernommen. Wissen wird zeitlich geprüft.

**Grenze** · Gilt für datierte Ereignisse. Eine nicht eingetragene Rückblende kann nicht automatisch datiert werden.

**Code** · [`src/routes/continuity.ts L142–148`](../../src/routes/continuity.ts#L142-L148) · [`server/filmDirection.ts L182–195`](../../server/filmDirection.ts#L182-L195) · [`server/storySupervisor.ts L125–139`](../../server/storySupervisor.ts#L125-L139)

**Tests** · [`tests/continuity.test.ts`](../../tests/continuity.test.ts) · [`tests/continuityRoutes.test.ts`](../../tests/continuityRoutes.test.ts) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts)

### 55 · Geheimnisse, Charakterwissen und dramaturgische Entwicklung.

**Teilweise** · [Vorgabe in Zeile 102](../../ZERO_MASTER_PLAN.md#L102)

Der Plan gibt nur die fälligen Texte an die Regie. Im Test bleibt das Hafenbuch bis zur dritten Folge verborgen. Wissen wird gegen Ereigniszeiten geprüft.

**Noch offen** · Ob eine Figur in jedem Dialog nur das Richtige wissen kann, bleibt in freier Sprache offen.

**Code** · [`server/continuity.ts L12–34`](../../server/continuity.ts#L12-L34) · [`server/filmDirection.ts L119–162`](../../server/filmDirection.ts#L119-L162) · [`src/zero/memory/seriesPlan.ts L140–159`](../../src/zero/memory/seriesPlan.ts#L140-L159) · [`server/storySupervisor.ts L217–251`](../../server/storySupervisor.ts#L217-L251)

**Tests** · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts) · [`tests/storySupervisor.test.ts`](../../tests/storySupervisor.test.ts) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts) · [`tests/continuity.test.ts`](../../tests/continuity.test.ts)

### 56 · Automatische Erkennung von Handlungswidersprüchen.

**Teilweise** · [Vorgabe in Zeile 103](../../ZERO_MASTER_PLAN.md#L103)

Die Regie blockiert bekannte Konflikte wie Auftritte nach dem Tod und widersprüchliche Identitäten.

**Noch offen** · Die Regeln erfassen definierte Fälle. Freie Kausalwidersprüche im Drehbuch bleiben ungeprüft.

**Code** · [`server/filmDirection.ts L27–104`](../../server/filmDirection.ts#L27-L104) · [`server.ts L3043–3044`](../../server.ts#L3043-L3044) · [`server/storySupervisor.ts L226–257`](../../server/storySupervisor.ts#L226-L257)

**Tests** · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts) · [`tests/storySupervisor.test.ts`](../../tests/storySupervisor.test.ts) · [`tests/continuityRoutes.test.ts`](../../tests/continuityRoutes.test.ts)

### 57 · Intelligente Fortsetzung vorheriger Episoden.

**Teilweise** · [Vorgabe in Zeile 104](../../ZERO_MASTER_PLAN.md#L104)

Der nächste freie Eintrag berücksichtigt frühere Projekte und begonnene Folgen. Die Testserie wechselt von Staffel 1 Folge 2 zu Staffel 2 Folge 1.

**Noch offen** · Die Handlung der Testserie ist vorgegeben. Eine selbstständige Fortsetzung mit überzeugender Dramaturgie bleibt offen.

**Code** · [`src/zero/memory/seriesPlan.ts L100–160`](../../src/zero/memory/seriesPlan.ts#L100-L160) · [`server/filmDirection.ts L119–162`](../../server/filmDirection.ts#L119-L162) · [`server.ts L3033–3064`](../../server.ts#L3033-L3064) · [`src/zero/studio/harborSeries.ts L6–39`](../../src/zero/studio/harborSeries.ts#L6-L39)

**Tests** · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts) · [`tests/directorContinuityMemory.test.ts`](../../tests/directorContinuityMemory.test.ts)

### 58 · Automatische Übernahme gespeicherter Prompts und Regie-Einstellungen.

**Erfüllt** · [Vorgabe in Zeile 105](../../ZERO_MASTER_PLAN.md#L105)

Beim Öffnen stellt ZERO Originalidee, Genre, Dauer, Figur, Modus, Stimmen und Musikoptionen wieder her.

**Grenze** · Ältere Projekte ohne Originaltext werden gekennzeichnet. Zustimmungen zu Übertragungen werden bewusst neu verlangt.

**Code** · [`lib/directorProjectForm.ts L37–59`](../../lib/directorProjectForm.ts#L37-L59) · [`components/FilmDirectorView.tsx L585–610`](../../components/FilmDirectorView.tsx#L585-L610)

**Tests** · [`tests/directorProjectForm.test.ts`](../../tests/directorProjectForm.test.ts) · [`tests/workspaceFilmRun.test.mjs`](../../tests/workspaceFilmRun.test.mjs)

### 59 · Vermeidung versehentlich doppelter Episoden.

**Teilweise** · [Vorgabe in Zeile 106](../../ZERO_MASTER_PLAN.md#L106)

Nummern, wiederholte unnummerierte Texte und laufende Anfragen derselben Serie werden geprüft. Die Regie lehnt veraltete Pläne ab.

**Noch offen** · Freie Umformulierungen können doppelt sein. Die Sperre vor Arbeitsbeginn gilt je Prozess. PostgreSQL prüft beim Speichern die Revision.

**Code** · [`server/filmDirection.ts L110–142`](../../server/filmDirection.ts#L110-L142) · [`server/filmDirection.ts L164–175`](../../server/filmDirection.ts#L164-L175) · [`server.ts L3028–3044`](../../server.ts#L3028-L3044) · [`src/zero/memory/seriesPlan.ts L149–182`](../../src/zero/memory/seriesPlan.ts#L149-L182)

**Tests** · [`tests/workspaceFilmRun.test.mjs`](../../tests/workspaceFilmRun.test.mjs) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts) · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs)

### 60 · Wiederverwendung bestehender Charakterreferenzen und Medienarchive.

**Erfüllt** · [Vorgabe in Zeile 107](../../ZERO_MASTER_PLAN.md#L107)

Bekannte Figuren und exakt passende Aufnahmen können erneut verwendet werden. Text, Stimme und Rollenidentität begrenzen die Übernahme.

**Grenze** · Widersprüchliche oder veränderte Vorlagen gelten nicht als sichere Treffer.

**Code** · [`server/directorContinuityMemory.ts L46–99`](../../server/directorContinuityMemory.ts#L46-L99) · [`src/zero/memory/directorCastVoices.ts L79–95`](../../src/zero/memory/directorCastVoices.ts#L79-L95) · [`src/zero/memory/localCast.ts L59–78`](../../src/zero/memory/localCast.ts#L59-L78) · [`lib/filmCastAudio.ts L166–198`](../../lib/filmCastAudio.ts#L166-L198)

**Tests** · [`tests/directorContinuityMemory.test.ts`](../../tests/directorContinuityMemory.test.ts) · [`tests/directorCastVoices.test.mjs`](../../tests/directorCastVoices.test.mjs) · [`tests/archiveResumeIdentity.test.ts`](../../tests/archiveResumeIdentity.test.ts) · [`tests/roleTakeIdentity.test.ts`](../../tests/roleTakeIdentity.test.ts)

## Abschnitt 8 · Filmstile

### 61 · Automatische Stilerkennung und Auswahl.

**Erfüllt** · [Vorgabe in Zeile 133](../../ZERO_MASTER_PLAN.md#L133)

Alle 15 Stilnamen haben Erkennungsregeln. Kombinationen, einfache Verneinungen und Vorrang expliziter Wünsche sind getestet.

**Grenze** · Belegt ist die Auswahl im Produktionsplan. Die tatsächliche Herstellungsweise wird separat bewertet.

**Code** · [`lib/filmStyleIntent.ts L4–20`](../../lib/filmStyleIntent.ts#L4-L20) · [`lib/filmStyleIntent.ts L51–69`](../../lib/filmStyleIntent.ts#L51-L69) · [`lib/productionSpecification.ts L150–161`](../../lib/productionSpecification.ts#L150-L161) · [`server.ts L3156–3160`](../../server.ts#L3156-L3160)

**Tests** · [`tests/filmStyleIntent.test.ts`](../../tests/filmStyleIntent.test.ts) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts)

### 62 · Individuelle Produktionsstrategien.

**Teilweise** · [Vorgabe in Zeile 134](../../ZERO_MASTER_PLAN.md#L134)

Alle Stile liefern eigene Vorgaben zu Inszenierung, Kamera und Erzählweise. Die Szenenerstellung verwendet diese Werte.

**Noch offen** · Ein Regieprofil ersetzt keine technische Umsetzung jeder der 15 Produktionsarten.

**Code** · [`lib/filmStyleIntent.ts L24–49`](../../lib/filmStyleIntent.ts#L24-L49) · [`server.ts L3070–3073`](../../server.ts#L3070-L3073) · [`server.ts L3229–3233`](../../server.ts#L3229-L3233)

**Tests** · [`tests/filmStyleIntent.test.ts`](../../tests/filmStyleIntent.test.ts) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts)

### 63 · Geeignete kostenlose Modelle.

**Teilweise** · [Vorgabe in Zeile 135](../../ZERO_MASTER_PLAN.md#L135)

Die Stilvorgabe erreicht den Bild- und Videoprompt. Die Auswahl prüft unter anderem Referenzbild, Sprache und Freigabe.

**Noch offen** · Die Wahl richtet sich primär nach dem Eingangsmaterial. Für jeden Stil fehlt ein praktisch abgenommenes kostenloses Modell.

**Code** · [`lib/directorModelRouter.ts L42–60`](../../lib/directorModelRouter.ts#L42-L60) · [`src/zero/intelligence/filmMediaRouter.ts L107–154`](../../src/zero/intelligence/filmMediaRouter.ts#L107-L154) · [`lib/filmStyleIntent.ts L156–167`](../../lib/filmStyleIntent.ts#L156-L167)

**Tests** · [`tests/directorModelRouter.test.ts`](../../tests/directorModelRouter.test.ts) · [`tests/filmMediaRouter.test.mjs`](../../tests/filmMediaRouter.test.mjs) · [`tests/filmStyleIntent.test.ts`](../../tests/filmStyleIntent.test.ts)

### 64 · Stilgerechte Beleuchtung, Kameraführung und Bewegungsregie.

**Teilweise** · [Vorgabe in Zeile 136](../../ZERO_MASTER_PLAN.md#L136)

Profile setzen konkrete Kameravorgaben sowie Textanweisungen zu Licht und Bewegung. Simulationen werden kenntlich gemacht.

**Noch offen** · Stilgerechtes Licht und Körperbewegung sind für alle 15 Varianten noch nicht in fertigen Filmen nachgewiesen.

**Code** · [`lib/filmStyleIntent.ts L25–41`](../../lib/filmStyleIntent.ts#L25-L41) · [`server.ts L3229–3244`](../../server.ts#L3229-L3244) · [`server.ts L3272–3279`](../../server.ts#L3272-L3279)

**Tests** · [`tests/filmStyleIntent.test.ts`](../../tests/filmStyleIntent.test.ts) · [`tests/cinematicMotion.test.ts`](../../tests/cinematicMotion.test.ts)

### 65 · Charakter- und Umgebungskonsistenz.

**Teilweise** · [Vorgabe in Zeile 137](../../ZERO_MASTER_PLAN.md#L137)

Referenzbilder und Figurenmerkmale können eine Szene verbinden. Stilbrüche begrenzen die Übernahme eines alten Bildes.

**Noch offen** · Ein wirklicher Bildvergleich von Figur und Ort auch bei Stilwechseln fehlt.

**Code** · [`lib/filmStyleIntent.ts L86–105`](../../lib/filmStyleIntent.ts#L86-L105) · [`src/zero/memory/directorCastAnchors.mjs L30–64`](../../src/zero/memory/directorCastAnchors.mjs#L30-L64) · [`lib/directorClipReference.ts L171–228`](../../lib/directorClipReference.ts#L171-L228)

**Tests** · [`tests/sceneClipContinuity.test.ts`](../../tests/sceneClipContinuity.test.ts) · [`tests/directorCastAnchorsIntegration.test.mjs`](../../tests/directorCastAnchorsIntegration.test.mjs) · [`tests/filmStyleIntent.test.ts`](../../tests/filmStyleIntent.test.ts)

### 66 · Kombination mehrerer Stile innerhalb eines Films.

**Teilweise** · [Vorgabe in Zeile 138](../../ZERO_MASTER_PLAN.md#L138)

Ein Film kann mehreren Stilen folgen. Pro Szene wird eine eindeutige Vorgabe übernommen, bei Mehrdeutigkeit erscheint eine Warnung.

**Noch offen** · Wechsel im Plan sind belegt. Ein zusammenhängender fertiger Film mit sämtlichen Stilübergängen ist noch nicht abgenommen.

**Code** · [`lib/filmStyleIntent.ts L131–167`](../../lib/filmStyleIntent.ts#L131-L167) · [`server.ts L3272–3277`](../../server.ts#L3272-L3277)

**Tests** · [`tests/filmStyleIntent.test.ts`](../../tests/filmStyleIntent.test.ts) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts)

## Abschnitt 9 · Aufträge und Speicher

### 67 · Permanente Speicherung sämtlicher Eingaben.

**Teilweise** · [Vorgabe in Zeile 146](../../ZERO_MASTER_PLAN.md#L146)

Entwürfe und Pläne lassen sich erneut öffnen. Die Planfassung bleibt erhalten. Der Dateiaustausch bewahrte einen 240 Zeichen langen Serientitel.

**Noch offen** · Die Datei enthält die Handlung. Ungespeicherte Eingaben oder Medien aus allen Studios sind damit noch nicht geräteübergreifend gesichert.

**Code** · [`lib/studioSession.ts L12–35`](../../lib/studioSession.ts#L12-L35) · [`components/FilmDirectorView.tsx L339–346`](../../components/FilmDirectorView.tsx#L339-L346) · [`src/zero/memory/seriesPlan.ts L67–97`](../../src/zero/memory/seriesPlan.ts#L67-L97) · [`src/zero/workspace/SeriesPlanPanel.tsx L90–129`](../../src/zero/workspace/SeriesPlanPanel.tsx#L90-L129)

**Tests** · [`tests/studioSession.test.ts`](../../tests/studioSession.test.ts) · [`tests/directorDraftApi.test.ts`](../../tests/directorDraftApi.test.ts) · [`tests/seriesPlan.test.ts`](../../tests/seriesPlan.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs)

### 68 · Projektspezifische Regie-Einstellungen.

**Erfüllt** · [Vorgabe in Zeile 147](../../ZERO_MASTER_PLAN.md#L147)

Das Projekt behält seine Regieoptionen. Ein übernommener Plan behält seine Fassung bis zur Bestätigung oder zum ausdrücklichen Lösen.

**Grenze** · Neue Übertragungen erfordern weiterhin eine eigene Freigabe.

**Code** · [`server.ts L3298–3340`](../../server.ts#L3298-L3340) · [`lib/directorProjectForm.ts L37–58`](../../lib/directorProjectForm.ts#L37-L58) · [`components/FilmDirectorView.tsx L585–608`](../../components/FilmDirectorView.tsx#L585-L608)

**Tests** · [`tests/directorProjectForm.test.ts`](../../tests/directorProjectForm.test.ts) · [`tests/directorProductionInputs.test.mjs`](../../tests/directorProductionInputs.test.mjs) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs)

### 69 · Persistente Produktionsaufträge.

**Erfüllt** · [Vorgabe in Zeile 148](../../ZERO_MASTER_PLAN.md#L148)

Der Server speichert einen Auftrag mit Projektstand und Reservierung vor der Ausführung. Ein späterer Abruf kann ihn zuordnen.

**Grenze** · Für registrierte Produktionsaufträge belegt. Ein lokaler Browser-Export läuft im Hintergrund nicht garantiert weiter.

**Code** · [`src/zero/kernel/projectModelJob.ts L45–94`](../../src/zero/kernel/projectModelJob.ts#L45-L94) · [`server/studioModelExecution.ts L14–80`](../../server/studioModelExecution.ts#L14-L80) · [`server/directorClipExecution.ts L79–94`](../../server/directorClipExecution.ts#L79-L94)

**Tests** · [`tests/studioModelExecution.test.ts`](../../tests/studioModelExecution.test.ts) · [`tests/directorClipExecution.test.ts`](../../tests/directorClipExecution.test.ts) · [`tests/directorRoleExecution.test.ts`](../../tests/directorRoleExecution.test.ts)

### 70 · Automatische Mediencheckpoints.

**Erfüllt** · [Vorgabe in Zeile 149](../../ZERO_MASTER_PLAN.md#L149)

Stimmen und Szenenclips werden vor der Weiterverarbeitung gesichert. Bestätigte MP4-Dateien lassen sich aus einem Speicherpunkt wieder öffnen.

**Grenze** · Vollständige Medien werden gesichert. Für ein abgebrochenes Einzelbild gibt es keinen eigenen Speicherpunkt.

**Code** · [`lib/voiceCheckpoint.ts L35–73`](../../lib/voiceCheckpoint.ts#L35-L73) · [`lib/filmProductionPipeline.ts L231–248`](../../lib/filmProductionPipeline.ts#L231-L248) · [`lib/videoExportCheckpoint.ts L302–334`](../../lib/videoExportCheckpoint.ts#L302-L334)

**Tests** · [`tests/voiceCheckpoint.test.ts`](../../tests/voiceCheckpoint.test.ts) · [`tests/videoExportCheckpoint.test.ts`](../../tests/videoExportCheckpoint.test.ts) · [`tests/productionResumeContracts.test.ts`](../../tests/productionResumeContracts.test.ts)

### 71 · Fortsetzbare Modelldownloads.

**Teilweise** · [Vorgabe in Zeile 150](../../ZERO_MASTER_PLAN.md#L150)

Der lokale Piper-Download speichert vollständige Blöcke und prüft beim Fortsetzen die Teilantwort des Servers.

**Noch offen** · Diese Technik ist auf die angebundenen Dateien beschränkt. Keine allgemeine Zusage für alle Modellquellen.

**Code** · [`lib/resumablePinnedDownload.ts L60–107`](../../lib/resumablePinnedDownload.ts#L60-L107) · [`lib/resumablePinnedDownload.ts L126–155`](../../lib/resumablePinnedDownload.ts#L126-L155) · [`lib/devicePiper.worker.ts L19–38`](../../lib/devicePiper.worker.ts#L19-L38)

**Tests** · [`tests/resumablePinnedDownload.test.ts`](../../tests/resumablePinnedDownload.test.ts)

### 72 · Größen-, Versions- und SHA-256-Integritätsprüfungen, soweit unterstützt.

**Erfüllt** · [Vorgabe in Zeile 151](../../ZERO_MASTER_PLAN.md#L151)

Beim unterstützten Modell und den Sprachwerkzeugen sind Revision, Bytezahl und SHA-256 vorgegeben. Beschädigte Daten werden verworfen.

**Grenze** · Nachweis anhand von Testdaten und festen Dateivorgaben. Kein neuer Modelldownload.

**Code** · [`lib/devicePiperContract.ts L2–14`](../../lib/devicePiperContract.ts#L2-L14) · [`lib/resumablePinnedDownload.ts L6–22`](../../lib/resumablePinnedDownload.ts#L6-L22) · [`lib/resumablePinnedDownload.ts L131–155`](../../lib/resumablePinnedDownload.ts#L131-L155)

**Tests** · [`tests/resumablePinnedDownload.test.ts`](../../tests/resumablePinnedDownload.test.ts) · [`tests/piperRolloutCompatibility.test.ts`](../../tests/piperRolloutCompatibility.test.ts)

### 73 · Globale Fortschrittsanzeige.

**Erfüllt** · [Vorgabe in Zeile 152](../../ZERO_MASTER_PLAN.md#L152)

Die gemeinsame Aufgabenansicht zeigt die gemeldeten Phasen und vorhandene Prozentwerte aus sechs Arbeitsbereichen.

**Grenze** · Unbekannter Fortschritt bleibt ohne erfundene Prozentangabe.

**Code** · [`src/zero/kernel/taskRegistry.ts L4–18`](../../src/zero/kernel/taskRegistry.ts#L4-L18) · [`src/zero/kernel/taskRegistry.ts L48–55`](../../src/zero/kernel/taskRegistry.ts#L48-L55) · [`src/zero/workspace/TaskCenter.tsx L17–55`](../../src/zero/workspace/TaskCenter.tsx#L17-L55)

**Tests** · [`tests/zeroTaskCenter.integration.test.mjs`](../../tests/zeroTaskCenter.integration.test.mjs) · [`tests/zeroCapabilityKernel.test.ts`](../../tests/zeroCapabilityKernel.test.ts)

### 74 · Pause, Fortsetzen und Abbrechen.

**Teilweise** · [Vorgabe in Zeile 153](../../ZERO_MASTER_PLAN.md#L153)

Das Studio kann laufende lokale Arbeit anhalten und gespeicherte Aufträge abhängig vom Zustand abbrechen oder wieder aufnehmen.

**Noch offen** · Nicht jeder übermittelte Auftrag lässt sich beim Anbieter pausieren oder zurückholen.

**Code** · [`src/zero/workspace/TaskCenter.tsx L29–55`](../../src/zero/workspace/TaskCenter.tsx#L29-L55) · [`src/zero/workspace/TaskCenter.tsx L143–160`](../../src/zero/workspace/TaskCenter.tsx#L143-L160) · [`components/FilmDirectorView.tsx L2327–2345`](../../components/FilmDirectorView.tsx#L2327-L2345)

**Tests** · [`tests/zeroTaskCenter.integration.test.mjs`](../../tests/zeroTaskCenter.integration.test.mjs) · [`tests/productionResumeContracts.test.ts`](../../tests/productionResumeContracts.test.ts)

### 75 · Wiederaufnahme nach Menüwechsel, Safari-Suspendierung, App-Wechsel und Neuladen.

**Teilweise** · [Vorgabe in Zeile 154](../../ZERO_MASTER_PLAN.md#L154)

Der unterbrochene erste Testfilm wurde aus gespeicherten Szenen fertiggestellt. Ein Planentwurf behält beim Neuladen seine Fassung.

**Noch offen** · Safari-Suspendierung, Speicherbereinigung und echter App-Wechsel auf dem iPhone sind nicht vollständig abgenommen.

**Code** · [`lib/studioSession.ts L36–71`](../../lib/studioSession.ts#L36-L71) · [`lib/filmProgressCheckpoint.ts L37–53`](../../lib/filmProgressCheckpoint.ts#L37-L53) · [`src/zero/workspace/TaskCenter.tsx L107–126`](../../src/zero/workspace/TaskCenter.tsx#L107-L126) · [`components/FilmDirectorView.tsx L2985–2998`](../../components/FilmDirectorView.tsx#L2985-L2998)

**Tests** · [`tests/studioSession.test.ts`](../../tests/studioSession.test.ts) · [`tests/filmProgressCheckpoint.test.mjs`](../../tests/filmProgressCheckpoint.test.mjs) · [`tests/zeroTaskCenter.integration.test.mjs`](../../tests/zeroTaskCenter.integration.test.mjs) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs)

### 76 · Wiederverwendung vollständig archivierter Medien.

**Erfüllt** · [Vorgabe in Zeile 155](../../ZERO_MASTER_PLAN.md#L155)

Exakt passende, geprüfte Medien und fertige Ausgaben können ohne neuen Generierungsauftrag übernommen werden.

**Grenze** · Bei geänderter Quelle, Rolle oder Projektrevision muss die Gültigkeit erneut geprüft werden.

**Code** · [`lib/filmProductionPipeline.ts L355–389`](../../lib/filmProductionPipeline.ts#L355-L389) · [`lib/directorClipJobs.ts L100–130`](../../lib/directorClipJobs.ts#L100-L130) · [`lib/videoExportCheckpoint.ts L302–334`](../../lib/videoExportCheckpoint.ts#L302-L334)

**Tests** · [`tests/archiveResumeIdentity.test.ts`](../../tests/archiveResumeIdentity.test.ts) · [`tests/archiveVoiceIntegration.test.ts`](../../tests/archiveVoiceIntegration.test.ts) · [`tests/videoExportCheckpoint.test.ts`](../../tests/videoExportCheckpoint.test.ts)

### 77 · Schutz vor doppelten GPU-Aufträgen.

**Erfüllt** · [Vorgabe in Zeile 156](../../ZERO_MASTER_PLAN.md#L156)

Das Studio prüft aktive Reservierungen, speichert den Auftrag und liest ihn vor dem Versand erneut. Eine konkurrierende Einreichung wird blockiert.

**Grenze** · Der Schutz gilt für die integrierten GPU-Wege. Fremde Aufträge außerhalb von ZERO sind nicht erfasst.

**Code** · [`server/directorClipExecution.ts L79–94`](../../server/directorClipExecution.ts#L79-L94) · [`server/directorClipExecution.ts L122–142`](../../server/directorClipExecution.ts#L122-L142) · [`server/directorRoleExecution.ts L118–159`](../../server/directorRoleExecution.ts#L118-L159)

**Tests** · [`tests/directorClipExecution.test.ts`](../../tests/directorClipExecution.test.ts) · [`tests/directorRoleExecution.test.ts`](../../tests/directorRoleExecution.test.ts) · [`tests/zeroGpuVideo.test.ts`](../../tests/zeroGpuVideo.test.ts)

### 78 · Prüfung unbekannter Provider-Auftragszustände vor erneuter Übermittlung.

**Erfüllt** · [Vorgabe in Zeile 157](../../ZERO_MASTER_PLAN.md#L157)

Ein unklarer Zustand wird gegen Auftragsprotokoll und Archiv geprüft. Ohne eindeutigen Nachweis wird nicht erneut gesendet.

**Grenze** · Sicheres Anhalten ist möglich, wenn der Anbieter keine belastbare Auskunft liefert.

**Code** · [`lib/directorClipJobs.ts L109–130`](../../lib/directorClipJobs.ts#L109-L130) · [`server/studioModelExecution.ts L96–118`](../../server/studioModelExecution.ts#L96-L118) · [`src/zero/memory/roleJobJournal.ts L22–56`](../../src/zero/memory/roleJobJournal.ts#L22-L56)

**Tests** · [`tests/studioModelExecution.test.ts`](../../tests/studioModelExecution.test.ts) · [`tests/productionResumePreflight.test.mjs`](../../tests/productionResumePreflight.test.mjs) · [`tests/qwenRoleRecovery.test.ts`](../../tests/qwenRoleRecovery.test.ts)

## Abschnitt 10 · Qualitätsprüfung

### 79 · Medienintegrität und Dekodierbarkeit.

**Erfüllt** · [Vorgabe in Zeile 165](../../ZERO_MASTER_PLAN.md#L165)

Der MP4-Export liest echte Spur- und Sampleinformationen und lässt Bilder im Browser dekodieren. Fehler verhindern die Freigabe.

**Grenze** · Technische Prüfung im unterstützten Format mit Stichproben, keine Inspektion jedes Pixels.

**Code** · [`lib/mp4Tracks.ts L607–630`](../../lib/mp4Tracks.ts#L607-L630) · [`lib/browserVideoDecode.ts L238–295`](../../lib/browserVideoDecode.ts#L238-L295) · [`lib/localVideoCompositor.ts L1578–1607`](../../lib/localVideoCompositor.ts#L1578-L1607)

**Tests** · [`tests/mp4RealMedia.test.ts`](../../tests/mp4RealMedia.test.ts) · [`tests/mp4Tracks.test.ts`](../../tests/mp4Tracks.test.ts) · [`tests/browserVideoDecode.test.ts`](../../tests/browserVideoDecode.test.ts)

### 80 · Audioqualität und Lautheit.

**Teilweise** · [Vorgabe in Zeile 166](../../ZERO_MASTER_PLAN.md#L166)

Der Mix prüft Spitzen und Lautstärke. Ein separater Messlauf hat die Lautheit aller drei fertigen AAC-Spuren mit den kleinen Kopien verglichen.

**Noch offen** · Die automatische Endkontrolle im Studio muss noch Programmlautheit, Verständlichkeit und hörbare Artefakte abdecken.

**Code** · [`lib/voicePcmQuality.ts L11–38`](../../lib/voicePcmQuality.ts#L11-L38) · [`lib/voiceLevelCorrection.ts L40–94`](../../lib/voiceLevelCorrection.ts#L40-L94) · [`lib/masterAudioHeadroom.ts L47–82`](../../lib/masterAudioHeadroom.ts#L47-L82)

**Tests** · [`tests/productionMediaQuality.test.ts`](../../tests/productionMediaQuality.test.ts) · [`tests/voiceLevelCorrection.test.mjs`](../../tests/voiceLevelCorrection.test.mjs) · [`tests/masterAudioHeadroom.test.mjs`](../../tests/masterAudioHeadroom.test.mjs)

### 81 · Bewegungsqualität und bewegungsarme Clips.

**Teilweise** · [Vorgabe in Zeile 167](../../ZERO_MASTER_PLAN.md#L167)

Das Studio prüft drei Bilder auf Bewegung. Ein separater Test dekodierte alle 1.920 Bilder je Film und Kopie und suchte nach Standbildern.

**Noch offen** · Eine automatische Prüfung aller Bilder im Studio und eine Bewertung von Rucklern und unnatürlichen Gelenkbewegungen fehlen.

**Code** · [`lib/clipQuality.ts L37–81`](../../lib/clipQuality.ts#L37-L81) · [`lib/clipQuality.ts L116–135`](../../lib/clipQuality.ts#L116-L135)

**Tests** · [`tests/clipQuality.test.ts`](../../tests/clipQuality.test.ts) · [`tests/archivedClipReview.test.ts`](../../tests/archivedClipReview.test.ts)

### 82 · Szenendauer und vollständige Videoabdeckung.

**Erfüllt** · [Vorgabe in Zeile 168](../../ZERO_MASTER_PLAN.md#L168)

Der Vollclip-Modus prüft für jede Szene Dauer, Zuordnung und Archivbestätigung. Bildraster und Enddauer werden verglichen.

**Grenze** · Gilt für den strengen Videomodus. Ein gekennzeichnetes Storyboard darf ohne generierte Clips auskommen.

**Code** · [`lib/fullSceneProduction.ts L46–113`](../../lib/fullSceneProduction.ts#L46-L113) · [`lib/filmProductionPipeline.ts L369–391`](../../lib/filmProductionPipeline.ts#L369-L391) · [`lib/filmProductionPipeline.ts L448–456`](../../lib/filmProductionPipeline.ts#L448-L456)

**Tests** · [`tests/fullSceneProduction.test.mjs`](../../tests/fullSceneProduction.test.mjs) · [`tests/fullSceneClips.test.ts`](../../tests/fullSceneClips.test.ts) · [`tests/videoFramePlan.test.ts`](../../tests/videoFramePlan.test.ts) · [`tests/productionTimelineIntegration.test.ts`](../../tests/productionTimelineIntegration.test.ts)

### 83 · Bildfehler und Charakterkonsistenz.

**Teilweise** · [Vorgabe in Zeile 169](../../ZERO_MASTER_PLAN.md#L169)

Technische Bildproben melden strukturarme Frames. Rollenkennungen und Gestaltungsvorgaben stabilisieren die Figuren.

**Noch offen** · Ein zuverlässiger Sichtvergleich von Gesichtern, Händen, Kleidung und anderen Bildfehlern über alle Frames fehlt.

**Code** · [`lib/clipQuality.ts L20–49`](../../lib/clipQuality.ts#L20-L49) · [`lib/technicalImageGrade.ts L5–56`](../../lib/technicalImageGrade.ts#L5-L56) · [`src/zero/memory/directorCastAnchors.mjs L30–64`](../../src/zero/memory/directorCastAnchors.mjs#L30-L64)

**Tests** · [`tests/clipQuality.test.ts`](../../tests/clipQuality.test.ts) · [`tests/technicalImageGrade.test.ts`](../../tests/technicalImageGrade.test.ts) · [`tests/directorCastAnchorsIntegration.test.mjs`](../../tests/directorCastAnchorsIntegration.test.mjs)

### 84 · Sprecherzuordnung und Lippensynchronisation.

**Teilweise** · [Vorgabe in Zeile 170](../../ZERO_MASTER_PLAN.md#L170)

Der Export prüft Rollen und Aufnahme vor der Animation. Bewegungsdaten verwenden nur die Sprechzeiten der zugeordneten Figur.

Vor dem Einsatz einer alternativen Aufnahme prüft der Dialogeditor deren Dauer mit der gewählten Kamera und der Gesamtlaufzeit. Die Aufnahme lässt sich vorher vollständig anhören. [Dialogeditor](../../src/zero/workspace/AnimeDialoguePanel.tsx)

**Noch offen** · Für fertige Bilder fehlt die unabhängige Prüfung, ob eine konkrete Mundform tatsächlich zum gesprochenen Laut passt.

**Code** · [`lib/castTimeline.mjs L49–94`](../../lib/castTimeline.mjs#L49-L94) · [`lib/castActorFrames.mjs L16–68`](../../lib/castActorFrames.mjs#L16-L68) · [`lib/dialogueVisemes.ts L57–110`](../../lib/dialogueVisemes.ts#L57-L110) · [`lib/localVideoCompositor.ts L797–826`](../../lib/localVideoCompositor.ts#L797-L826)

**Tests** · [`tests/castTimeline.test.mjs`](../../tests/castTimeline.test.mjs) · [`tests/castActorFrames.test.mjs`](../../tests/castActorFrames.test.mjs) · [`tests/dialogueVisemes.test.mjs`](../../tests/dialogueVisemes.test.mjs) · [`tests/castFitClock.test.mjs`](../../tests/castFitClock.test.mjs)

### 85 · Audio-Video- und Untertitelsynchronisation.

**Teilweise** · [Vorgabe in Zeile 171](../../ZERO_MASTER_PLAN.md#L171)

Untertitel nutzen Bildraster und Rollenfenster. Der Export vergleicht Anfang, Ende und Dauer der beiden MP4-Spuren.

**Noch offen** · Gleiche Spurdauer beweist keine Wortgenauigkeit. Langzeittest mit gesprochenem Text auf dem iPhone offen.

**Code** · [`lib/videoSubtitles.ts L28–96`](../../lib/videoSubtitles.ts#L28-L96) · [`lib/castCaptionWindows.mjs L5–43`](../../lib/castCaptionWindows.mjs#L5-L43) · [`lib/mp4Timeline.ts L527–548`](../../lib/mp4Timeline.ts#L527-L548)

**Tests** · [`tests/videoSubtitles.test.ts`](../../tests/videoSubtitles.test.ts) · [`tests/captionPauseSnap.test.mjs`](../../tests/captionPauseSnap.test.mjs) · [`tests/mp4Timeline.test.ts`](../../tests/mp4Timeline.test.ts)

### 86 · Beschädigte und unvollständige Medien.

**Erfüllt** · [Vorgabe in Zeile 172](../../ZERO_MASTER_PLAN.md#L172)

Ungültige Manifeste, beschädigte Datenblöcke, fehlende Samples und unvollständige Archivnachweise werden zurückgewiesen.

**Grenze** · Die technischen Prüfungen betreffen die unterstützten Dateitypen und gesicherten Quellnachweise.

**Code** · [`lib/videoExportCheckpoint.ts L85–144`](../../lib/videoExportCheckpoint.ts#L85-L144) · [`lib/fullSceneClips.ts L92–124`](../../lib/fullSceneClips.ts#L92-L124) · [`lib/localVideoCompositor.ts L1578–1592`](../../lib/localVideoCompositor.ts#L1578-L1592)

**Tests** · [`tests/videoExportCheckpoint.test.ts`](../../tests/videoExportCheckpoint.test.ts) · [`tests/fullSceneClips.test.ts`](../../tests/fullSceneClips.test.ts) · [`tests/mp4Tracks.test.ts`](../../tests/mp4Tracks.test.ts)

### 87 · Kontrollierte Fehlerbehebung ausschließlich betroffener Komponenten.

**Teilweise** · [Vorgabe in Zeile 173](../../ZERO_MASTER_PLAN.md#L173)

Ein betroffener Clip kann aus dem bestätigten Originalergebnis repariert werden. Szenenkorrekturen bekommen eine eigene Version.

Beim Wechsel einer Sprachaufnahme verwendet der Dialogeditor vorhandene, weiterhin passende Bildspuren wieder. Der Test wechselt die Stimme einer Zeile und prüft, dass die zweite Einstellung aus dem Cache erhalten bleibt. [Dialogtests](../../tests/paperDialogue.test.ts)

**Noch offen** · Für beliebige Fehlerarten fehlt eine durchgängig gezielte Wiederherstellung. Unklare Fälle bleiben gesperrt.

**Code** · [`lib/directorClipJobs.ts L141–163`](../../lib/directorClipJobs.ts#L141-L163) · [`components/FilmDirectorView.tsx L1985–2013`](../../components/FilmDirectorView.tsx#L1985-L2013) · [`server.ts L3429–3437`](../../server.ts#L3429-L3437)

**Tests** · [`tests/archiveResumeIdentity.test.ts`](../../tests/archiveResumeIdentity.test.ts) · [`tests/projectVideoRecovery.test.ts`](../../tests/projectVideoRecovery.test.ts) · [`tests/filmDirection.test.ts`](../../tests/filmDirection.test.ts)

## Abschnitt 11 · Produktion und Export

### 88 · Vollständige Ein-Klick-Produktion.

**Teilweise** · [Vorgabe in Zeile 185](../../ZERO_MASTER_PLAN.md#L185)

Der Filmstart verbindet Entwurf, Stimme, Szenen, Schnitt und Datei. Ein lokaler Testfilm hat einen eigenen direkten Start.

**Noch offen** · Eine beliebige Idee ist noch kein verlässlich fertiger KI-Film mit nur einem Tippen. Fehlende Ressourcen und Freigaben stoppen den Ablauf.

**Code** · [`components/FilmDirectorView.tsx L1531–1553`](../../components/FilmDirectorView.tsx#L1531-L1553) · [`components/FilmDirectorView.tsx L2588–2604`](../../components/FilmDirectorView.tsx#L2588-L2604) · [`lib/filmProductionPipeline.ts L99–148`](../../lib/filmProductionPipeline.ts#L99-L148) · [`lib/filmProductionPipeline.ts L369–391`](../../lib/filmProductionPipeline.ts#L369-L391)

**Tests** · [`tests/filmProductionOfflineE2E.test.ts`](../../tests/filmProductionOfflineE2E.test.ts) · [`tests/filmProductionPipeline.test.ts`](../../tests/filmProductionPipeline.test.ts) · [`tests/workspaceFilmRun.test.mjs`](../../tests/workspaceFilmRun.test.mjs)

### 89 · Standarddauer 80 Sekunden.

**Erfüllt** · [Vorgabe in Zeile 186](../../ZERO_MASTER_PLAN.md#L186)

Die Regie startet mit 80 Sekunden. Auch eine fünfsekündige Regenanweisung ändert diesen Standard nicht.

**Grenze** · Eine ausdrücklich gewählte Dauer darf den Standard ändern.

**Code** · [`components/FilmDirectorView.tsx L216–235`](../../components/FilmDirectorView.tsx#L216-L235) · [`server.ts L2987–2997`](../../server.ts#L2987-L2997) · [`lib/productionSpecification.ts L40–64`](../../lib/productionSpecification.ts#L40-L64)

**Tests** · [`tests/filmProductionPipeline.test.ts`](../../tests/filmProductionPipeline.test.ts) · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts) · [`tests/seriesPlanPanel.integration.test.mjs`](../../tests/seriesPlanPanel.integration.test.mjs)

### 90 · Maximale Dauer 1.200 Sekunden.

**Erfüllt** · [Vorgabe in Zeile 187](../../ZERO_MASTER_PLAN.md#L187)

Der Produktionsplan und die Endprüfung begrenzen die Länge auf 1.200 Sekunden. Das Bildraster wird auch am Grenzwert geprüft.

**Grenze** · Bestätigt ist die Grenze. Über 120 Sekunden braucht der gesprochene Export den Aufnahmeweg. Ein echter 20-Minuten-Lauf auf dem iPhone steht aus.

**Code** · [`lib/productionGraph.ts L5–12`](../../lib/productionGraph.ts#L5-L12) · [`server/filmDirectorProduction.ts L15–19`](../../server/filmDirectorProduction.ts#L15-L19) · [`lib/filmProductionPipeline.ts L448–456`](../../lib/filmProductionPipeline.ts#L448-L456) · [`src/zero/evolution/exportReadiness.ts L27–32`](../../src/zero/evolution/exportReadiness.ts#L27-L32)

**Tests** · [`tests/filmLimits.test.ts`](../../tests/filmLimits.test.ts) · [`tests/productionGraph.test.ts`](../../tests/productionGraph.test.ts) · [`tests/productionTimelineIntegration.test.ts`](../../tests/productionTimelineIntegration.test.ts)

### 91 · Automatische Szenenaufteilung.

**Erfüllt** · [Vorgabe in Zeile 188](../../ZERO_MASTER_PLAN.md#L188)

Fehlt ein eigener Zeitplan, teilt ZERO nach Dauer und Produktionsmodus auf. Restsekunden werden verteilt.

**Grenze** · Der Vollclip-Modus ist auf 120 Szenen und höchstens zehn Sekunden pro LTX-Clip ausgelegt.

**Code** · [`server/filmDirectorProduction.ts L8–22`](../../server/filmDirectorProduction.ts#L8-L22) · [`server/offlineFilmDraft.ts L129–135`](../../server/offlineFilmDraft.ts#L129-L135) · [`server/offlineFilmDraft.ts L177–191`](../../server/offlineFilmDraft.ts#L177-L191) · [`src/zero/core/mediaContracts.ts L2–5`](../../src/zero/core/mediaContracts.ts#L2-L5)

**Tests** · [`tests/filmDirectorProduction.test.ts`](../../tests/filmDirectorProduction.test.ts) · [`tests/offlineFilmDraft.test.ts`](../../tests/offlineFilmDraft.test.ts) · [`tests/fullSceneProduction.test.mjs`](../../tests/fullSceneProduction.test.mjs)

### 92 · Hochformat 9:16 und Querformat 16:9.

**Erfüllt** · [Vorgabe in Zeile 189](../../ZERO_MASTER_PLAN.md#L189)

Die Auswahl wechselt Breite und Höhe für Hochformat und Querformat. Der Export vergleicht seine tatsächlichen Abmessungen.

**Grenze** · Belegt sind 9:16 und 16:9.

**Code** · [`lib/productionSpecification.ts L140–152`](../../lib/productionSpecification.ts#L140-L152) · [`lib/localVideoCompositor.ts L457–471`](../../lib/localVideoCompositor.ts#L457-L471)

**Tests** · [`tests/productionSpecification.test.ts`](../../tests/productionSpecification.test.ts) · [`tests/localVideoCompositorRecorder.integration.test.mjs`](../../tests/localVideoCompositorRecorder.integration.test.mjs)

### 93 · Full HD als Zielqualität.

**Erfüllt** · [Vorgabe in Zeile 190](../../ZERO_MASTER_PLAN.md#L190)

Standardziel ist 1080 × 1920 oder 1920 × 1080. Der Export prüft das dekodierte Ergebnis.

**Grenze** · Ab 600 Sekunden wechselt das iPhone zum Speicherschutz auf 720p. Bestimmte Ausweichwege nutzen ebenfalls 720p.

**Code** · [`lib/localVideoCompositor.ts L460–470`](../../lib/localVideoCompositor.ts#L460-L470) · [`lib/localVideoCompositor.ts L1126–1132`](../../lib/localVideoCompositor.ts#L1126-L1132) · [`lib/localVideoCompositor.ts L1601–1607`](../../lib/localVideoCompositor.ts#L1601-L1607)

**Tests** · [`tests/localVideoCompositorRecorder.integration.test.mjs`](../../tests/localVideoCompositorRecorder.integration.test.mjs) · [`tests/videoRecorderProfiles.test.ts`](../../tests/videoRecorderProfiles.test.ts)

### 94 · H.264/AAC-kompatibler MP4-Export.

**Erfüllt** · [Vorgabe in Zeile 191](../../ZERO_MASTER_PLAN.md#L191)

Alle drei Testfilme enthalten H.264-Bild und AAC-Ton mit 48 kHz. Die 720p-Kopie prüft die ursprünglichen Tonpakete einzeln.

**Grenze** · Erfordert verfügbare Encoder und erfolgreiche technische Abnahme. Ein WebM zählt hier nicht als MP4.

**Code** · [`lib/browserAacExport.ts L10–45`](../../lib/browserAacExport.ts#L10-L45) · [`lib/mp4Tracks.ts L295–346`](../../lib/mp4Tracks.ts#L295-L346) · [`src/zero/studio/compactMp4.ts L54–81`](../../src/zero/studio/compactMp4.ts#L54-L81) · [`src/zero/studio/compactMp4.ts L110–157`](../../src/zero/studio/compactMp4.ts#L110-L157)

**Tests** · [`tests/mp4RealMedia.test.ts`](../../tests/mp4RealMedia.test.ts) · [`tests/mp4Tracks.test.ts`](../../tests/mp4Tracks.test.ts) · [`tests/localVideoCompositorRecorder.integration.test.mjs`](../../tests/localVideoCompositorRecorder.integration.test.mjs) · [`tests/compactMp4.test.ts`](../../tests/compactMp4.test.ts)

### 95 · Speicheroptimierung für das iPhone.

**Teilweise** · [Vorgabe in Zeile 192](../../ZERO_MASTER_PLAN.md#L192)

Der Browser schreibt in begrenzten Blöcken. Die optionale Kopie verwendet das fertige Original und bricht vor der Grenze von 20.000.000 Byte ab.

**Noch offen** · Spitzenverbrauch und Absturzfreiheit unter realem iOS-Speicherdruck bleiben zu messen.

**Code** · [`lib/videoChunkSink.ts L110–166`](../../lib/videoChunkSink.ts#L110-L166) · [`lib/videoFramePlan.ts L101–120`](../../lib/videoFramePlan.ts#L101-L120) · [`src/zero/studio/compactMp4.ts L11–54`](../../src/zero/studio/compactMp4.ts#L11-L54) · [`src/zero/studio/compactMp4.ts L99–157`](../../src/zero/studio/compactMp4.ts#L99-L157)

**Tests** · [`tests/compactMp4.test.ts`](../../tests/compactMp4.test.ts) · [`tests/videoChunkSink.test.ts`](../../tests/videoChunkSink.test.ts) · [`tests/videoFramePlan.test.ts`](../../tests/videoFramePlan.test.ts) · [`tests/compactMp4Panel.integration.test.mjs`](../../tests/compactMp4Panel.integration.test.mjs)

### 96 · Zuverlässiges Speichern und Teilen.

**Teilweise** · [Vorgabe in Zeile 193](../../ZERO_MASTER_PLAN.md#L193)

Die kompakte Kopie wird separat geprüft und erst nach einem zweiten Tipp übergeben. Abbruch und Hintergrundwechsel lassen das Original verfügbar.

**Noch offen** · Offen bleiben das echte iPhone, die letzte Übergabe an Dateien oder Fotos und die Speichergrenze auf dem Gerät.

**Code** · [`src/zero/workspace/CompactMp4Panel.tsx L35–117`](../../src/zero/workspace/CompactMp4Panel.tsx#L35-L117) · [`components/FilmDirectorView.tsx L3176–3205`](../../components/FilmDirectorView.tsx#L3176-L3205) · [`lib/videoExport.ts L60–131`](../../lib/videoExport.ts#L60-L131) · [`lib/videoShareLifecycle.ts L30–87`](../../lib/videoShareLifecycle.ts#L30-L87)

**Tests** · [`tests/videoExport.test.ts`](../../tests/videoExport.test.ts) · [`tests/videoShareLifecycle.test.ts`](../../tests/videoShareLifecycle.test.ts) · [`tests/videoDownloadLease.test.ts`](../../tests/videoDownloadLease.test.ts) · [`tests/compactMp4Panel.integration.test.mjs`](../../tests/compactMp4Panel.integration.test.mjs)

### 97 · Technische Prüfung der fertigen Ausgabedatei.

**Erfüllt** · [Vorgabe in Zeile 194](../../ZERO_MASTER_PLAN.md#L194)

Das Studio prüft Spuren, Zeitachsen und drei decodierte Bilder. Bei kleinen Kopien prüft es zusätzlich Dateigröße, Bildzahl, Abmessungen und Tonpakete.

**Grenze** · Das ist eine technische Freigabe. Künstlerische Qualität wird unabhängig bewertet.

**Code** · [`lib/localVideoCompositor.ts L1578–1610`](../../lib/localVideoCompositor.ts#L1578-L1610) · [`lib/mp4Timeline.ts L527–548`](../../lib/mp4Timeline.ts#L527-L548) · [`lib/browserVideoDecode.ts L238–295`](../../lib/browserVideoDecode.ts#L238-L295) · [`src/zero/studio/compactMp4.ts L123–157`](../../src/zero/studio/compactMp4.ts#L123-L157)

**Tests** · [`tests/mp4Tracks.test.ts`](../../tests/mp4Tracks.test.ts) · [`tests/mp4RealMedia.test.ts`](../../tests/mp4RealMedia.test.ts) · [`tests/browserVideoDecode.test.ts`](../../tests/browserVideoDecode.test.ts) · [`tests/compactMp4.test.ts`](../../tests/compactMp4.test.ts)

### 98 · Erhaltung sämtlicher abgeschlossener Produktionsschritte.

**Teilweise** · [Vorgabe in Zeile 195](../../ZERO_MASTER_PLAN.md#L195)

Die Regie kann gesicherte Aufnahmen wiederverwenden. Kopieren lässt das fertige Original bestehen. Die Plandatei bewahrt zusätzlich die Texte.

**Noch offen** · Für jeden abgeschlossenen Teilschritt nach Geräteverlust oder gelöschtem Browserspeicher fehlt eine vollständige Wiederherstellungsgarantie.

**Code** · [`lib/filmProductionPipeline.ts L313–345`](../../lib/filmProductionPipeline.ts#L313-L345) · [`lib/videoExportCheckpoint.ts L302–334`](../../lib/videoExportCheckpoint.ts#L302-L334) · [`lib/filmProgressCheckpoint.ts L37–53`](../../lib/filmProgressCheckpoint.ts#L37-L53)

**Tests** · [`tests/productionResumeContracts.test.ts`](../../tests/productionResumeContracts.test.ts) · [`tests/episodeCheckpointAssembly.test.mjs`](../../tests/episodeCheckpointAssembly.test.mjs) · [`tests/videoExportCheckpoint.test.ts`](../../tests/videoExportCheckpoint.test.ts)

## Abnahme nach Abschnitt 25

Alle sieben folgenden Freigaben benötigen noch Nachweise. Sie sind in der Summe von 98 Zielen nicht zusätzlich gezählt.

- **V24 · Modellauswahl** – Aktuelle Freigaben und reale, kostenfreie Läufe für Sprache, Bild und Video.
- **V25 · Stimmen** – Natürlichkeit, Emotionen und Verständlichkeit in neuen Mehrstimmenszenen hören.
- **V26 · Bewegung** – Neuronale Szenen und glaubwürdige Interaktionen mehrerer Figuren zeigen.
- **V27 · Kontinuität** – Figurenbild, Stimmen und sichtbare Lippenbewegung über mehrere Folgen abnehmen.
- **V28 · Regie und Korrektur** – Gezielte Korrekturen und die vollständige Regie im Produktionslauf nachweisen.
- **V29 · Gesamtproduktion** – Alle geforderten Produktionswege gemeinsam in einem neuen 80-Sekunden-Film prüfen.
- **V30 · iPhone** – Auf einem physischen Gerät speichern, abspielen, unterbrechen und wiederaufnehmen.

Die [Vorlage für drei Folgen](../examples/ZERO-Folgenplan-Das-Licht-im-Hafen.json) enthält nur die Serienhandlung und ihre Nummerierung. Eine Übernahme ist für eine leere Serie vorgesehen.
