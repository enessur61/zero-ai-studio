# ZERO AI Studio · Die 98 Ziele nach dem zweiten Schnitt

30. Dezember 2026 · Geprüfter Produktcode `ed681ffeed6cbcb204a8b4eca0dc966387be6bc7`

**40 Ziele sind im angegebenen Umfang erfüllt, 58 teilweise umgesetzt.** Bei 44 Zielen ändert sich die Begründung oder die Grenze der Prüfung. Die Einstufungen der [vorherigen Prüfung](zero-master-98-stand-20261230.md) bleiben bestehen. Die 98 Punkte stammen unverändert aus den Abschnitten 2 bis 11 des [Masterplans](../../ZERO_MASTER_PLAN.md). Die sieben phasenübergreifenden Abnahmen V24 bis V30 stehen im [Entwicklungsprotokoll](../../ZERO_PROGRESS.md).

Für jeden Punkt nennt die Liste den Befund, den noch offenen Nachweis oder die Grenze des Tests, die Fundstellen und die ausgeführten Tests. Die Verweise betreffen 126 Implementierungsdateien und 129 Testdateien dieses Stands. Die Tests belegen die genannten Teilfunktionen. Qualitätsurteile über natürliche Sprache, freie Kamerabewegungen und einen vollständigen iPhone-Durchlauf bleiben gesonderte Abnahmen.

## Schwerpunkte

- **Punkte 10–14 und 17.** Die beiden 80-Sekunden-Filme haben 3D-Dialoge und eine Übergabe der Laterne. Ein lokal trainiertes Netz berechnet Licht am Himmel und auf dem Wasser. Figur und Kamera sind prozedural.
- **Punkte 20–38 und 83–84.** Beide Browser bestätigten 35 Sprechzeilen und 27 Rollenbilder. Von 90 Stichproben zur Mundöffnung von Jaro waren 86 eindeutig passend. Vier blieben unklar. Eine getrennte Messung ergab dieselbe Zahl. Für jede dieser Stellen lassen sich das Messbild und seine vier Nachbarbilder prüfen.
- **Punkte 48, 85 und 94–98.** Das erste kleine Video zeigte bei 54,54 Sekunden noch den vorherigen Untertitel. Der neue Schnitt schützt die Wechsel. Die Einzelprüfung fand bei den beiden neuen Kopien für alle 3.840 Bilder den erwarteten Textbereich oder die vorgesehene Lücke.

## Übersicht

| Bereich | Erfüllt | Teilweise | Gesamt |
| --- | ---: | ---: | ---: |
| Modellauswahl | 3 | 6 | 9 |
| Video und Animation | 2 | 8 | 10 |
| Stimmen | 3 | 8 | 11 |
| Figuren und Lippenbewegung | 6 | 3 | 9 |
| Ton und Musik | 3 | 6 | 9 |
| Serien und Kontinuität | 4 | 8 | 12 |
| Filmstile | 1 | 5 | 6 |
| Aufträge und Speicher | 8 | 4 | 12 |
| Qualitätsprüfung | 3 | 6 | 9 |
| Produktion und Export | 7 | 4 | 11 |
| **Alle** | **40** | **58** | **98** |

SHA-256 der kompakten JSON-Liste in `Pruefung/Aktuell/ZERO-98-Dialoge.json` im Quellpaket ist `f8a6e4d374f31b90759589831e68c751a3a3f53cc4f0358733327db4c43e49e6`.

## Modellauswahl

### 01 · Automatische Erkennung von Aufgabe, Stil, Komplexität und Qualitätsanforderungen.

**Teilweise** · [Masterplan, Z. 17](../../ZERO_MASTER_PLAN.md#L17)

ZERO erkennt Textaufgaben, Medienwünsche, Stile und explizite Auflösungswünsche. Kurze Grüße haben eine eigene Klasse.

**Offen**

Eine belastbare gemeinsame Bewertung von Komplexität und Qualitätsbedarf über alle Studios fehlt.

**Code**

`lib/intelligentModelRouter.ts` Z. 6–19, `lib/productionSpecification.ts` Z. 140–155, `src/zero/intelligence/goalRouter.ts` Z. 45–75

**Tests**

`tests/intelligentModelRouter.test.ts`, `tests/productionSpecification.test.ts`

### 02 · Automatische Modellwahl unmittelbar beim Erstellen, Senden oder Produzieren.

**Teilweise** · [Masterplan, Z. 18](../../ZERO_MASTER_PLAN.md#L18)

Der Chat wählt beim Senden, der Director vor dem Produktionsstart. Beide prüfen verfügbare Kandidaten.

**Offen**

Die automatische Wahl ist nicht für jede Erstellungsart mit einem tatsächlich verfügbaren Modell belegt.

**Code**

`server.ts` Z. 1531–1537, `components/FilmDirectorView.tsx` Z. 1250–1266, `server/zeroRouter.ts` Z. 27–62

**Tests**

`tests/zeroRouter.test.ts`, `tests/filmMediaRouter.test.mjs`

### 03 · Unterstützung für Chat, Recherche, Programmierung, Drehbuch, Bilder, Video, Animation, Stimmen, Musik und Export.

**Teilweise** · [Masterplan, Z. 19](../../ZERO_MASTER_PLAN.md#L19)

Der Router trennt Text-, Medien- und Filmziele. Der Filmplan führt auch Musik, Animation und Export als Schritte.

**Offen**

Für alle zehn Einsatzarten fehlt der durchgängige Nachweis der jeweils passenden automatischen Ausführung.

**Code**

`src/zero/intelligence/goalRouter.ts` Z. 45–75, `server/zeroRouter.ts` Z. 66–118, `src/zero/compiler/infinityProductionPlan.ts` Z. 70–97

**Tests**

`tests/infinityProductionPlan.test.ts`, `tests/zeroWorkspaceGoal.integration.test.mjs`

### 04 · Intelligente Kombination mehrerer spezialisierter Modelle.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 20](../../ZERO_MASTER_PLAN.md#L20)

Die zwei Küstenfolgen verbinden lokal berechnete Sprachaufnahmen mit einem kleinen Netz für Mundbewegungen und einem zweiten für Himmel und Wasser.

**Offen**

Die gemeinsame Auswahl und Ausführung mehrerer großer Modelle unter bestätigtem Gratis-Kontingent steht aus.

**Code**

`src/zero/intelligence/filmMediaRouter.ts` Z. 107–154, `components/FilmDirectorView.tsx` Z. 1726–1742, `server/studioPiper.ts` Z. 54–99, `src/zero/studio/speechSpectrum.ts` Z. 83–136, `src/zero/studio/coastalLight.ts` Z. 41–146

**Tests**

`tests/newFilmVideoRoutes.test.mjs`, `tests/filmMediaRouter.test.mjs`, `tests/studioPiper.test.ts`, `tests/speechSpectrum.test.ts`, `tests/coastalLight.test.ts`

### 05 · Prüfung von Verfügbarkeit, kostenlosen Kontingenten, Hardwareanforderungen und Kompatibilität.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 21](../../ZERO_MASTER_PLAN.md#L21)

Die Auswahl prüft Freigaben, Laufzeitmeldungen, das Tagesbudget und die verfügbare GPU-Zeit. Die deutsche Piper-Stimme startet in der privaten Vorschau nur mit bestätigter Modell- und Konfigurationsdatei.

**Offen**

Ein Gerätetest für die nötige Leistung und Kompatibilität aller angebotenen Modelle fehlt.

**Code**

`src/zero/core/modelEligibility.ts` Z. 14–50, `server/modelActivationPolicy.ts` Z. 200–215, `lib/zeroGpuReadiness.ts` Z. 188–230, `server/studioPiper.ts` Z. 16–49, `server/studioPiperWorker.mjs` Z. 21–65

**Tests**

`tests/modelActivationPolicy.test.ts`, `tests/zeroGpuReadiness.test.mjs`, `tests/studioPiper.test.ts`

### 06 · Kontrollierte kostenlose Modellalternativen bei Ausfällen.

**Erfüllt** · [Masterplan, Z. 22](../../ZERO_MASTER_PLAN.md#L22)

Ein klarer lokaler Vorbereitungsfehler erlaubt den Wechsel zur geprüften Ersatzstimme. Bei unbekanntem Auftragsstand oder fehlender Alternative stoppt ZERO.

**Geltungsbereich**

Der kontrollierte Wechsel ist getestet. Er garantiert keine ständig verfügbare Alternative.

**Code**

`lib/intelligentModelRouter.ts` Z. 60–85, `src/zero/intelligence/filmMediaRouter.ts` Z. 51–65

**Tests**

`tests/intelligentModelRouter.test.ts`, `tests/filmMediaRouter.test.mjs`

### 07 · Keine manuelle Modellauswahl als Voraussetzung.

**Erfüllt** · [Masterplan, Z. 23](../../ZERO_MASTER_PLAN.md#L23)

Chat und Filmproduktion können ohne konkrete Modell-ID starten. Der automatische Weg behält die nötigen Freigaben bei.

**Geltungsbereich**

Eine blockierte Ressource kann den Start weiterhin verhindern.

**Code**

`server/zeroRouter.ts` Z. 27–54, `components/FilmDirectorView.tsx` Z. 1250–1266, `src/zero/intelligence/filmMediaRouter.ts` Z. 73–99

**Tests**

`tests/zeroRouter.test.ts`, `tests/filmMediaRouter.test.mjs`

### 08 · Keine unbeabsichtigte Qualitätsreduzierung.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 24](../../ZERO_MASTER_PLAN.md#L24)

Explizite Anforderungen an Dialog, Einzelstimmen und Bildformat begrenzen die Ersatzwahl. Die kleine Filmkopie behält die AAC-Pakete. Das Studio kann Original und Kopie bei jedem Untertitelwechsel vergleichen.

**Offen**

Ein Vergleich der sichtbaren und hörbaren Qualität vor und nach jedem Wechsel fehlt.

**Code**

`lib/directorModelRouter.ts` Z. 36–67, `src/zero/intelligence/filmMediaRouter.ts` Z. 51–65, `lib/productionSpecification.ts` Z. 140–155, `src/zero/studio/compactMp4.ts` Z. 58–172, `src/zero/studio/compareCaptions.ts` Z. 40–135

**Tests**

`tests/directorModelRouter.test.ts`, `tests/filmMediaRouter.test.mjs`, `tests/compareCaptions.test.ts`, `tests/captionReview.integration.test.mjs`

### 09 · Strikte 0-Euro-Kostensperre.

**Erfüllt** · [Masterplan, Z. 25](../../ZERO_MASTER_PLAN.md#L25)

Der Server blockiert unbekannte Anbieter, bezahlte Modelle und fehlende Freigaben. Der Kostenrahmen muss auf null stehen.

**Geltungsbereich**

Die Sperre im Code ist geprüft. Tarife und Freikontingente müssen bei Nutzung aktuell bestätigt sein.

**Code**

`server/zeroCostGuard.ts` Z. 123–157, `server/modelActivationPolicy.ts` Z. 200–215, `src/zero/core/modelEligibility.ts` Z. 39–52

**Tests**

`tests/zeroCostGuard.test.ts`, `tests/zeroRouter.test.ts`, `tests/quotaGuardHardening.test.ts`

## Video und Animation

### 10 · Echte bewegte KI-Szenen statt Standbildern.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 31](../../ZERO_MASTER_PLAN.md#L31)

In zwei Filmen bewegen sich Figuren, Kamera und Laterne in einer berechneten 3D-Szene. Ein selbst trainiertes kleines Netz zeichnet Licht auf Himmel und Wasser.

**Offen**

Die Figuren und ihre Bewegungen sind prozedural. Frei beschriebene Szenen sind noch nicht vollständig mit einem Videomodell erzeugt und abgenommen.

**Code**

`lib/zeroGpuVideo.ts` Z. 31–82, `components/FilmDirectorView.tsx` Z. 2250–2263, `lib/narrativeScene3d.ts` Z. 161–181, `src/zero/studio/coastalLight.ts` Z. 41–146, `lib/narrativeScene3d.ts` Z. 313–470

**Tests**

`tests/zeroGpuVideo.test.ts`, `tests/narrativeScene3d.test.ts`, `tests/coastalLight.test.ts`, `tests/facialPerformance.test.ts`

### 11 · Natürliche Körperbewegungen, Gestik und Gesichtsausdrücke.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 32](../../ZERO_MASTER_PLAN.md#L32)

Blick, Lider, Brauen, Kiefer und Lippen reagieren auf Sprache. Hände und Finger folgen der Übergabe einer Laterne in beiden Richtungen.

**Offen**

Natürlichkeit von Mimik und Gestik bei freien Dialogen und Ganzkörperbewegungen fehlt in der Sichtprüfung.

**Code**

`lib/narrativeScene3d.ts` Z. 328–354, `lib/actorFaceTrack.mjs` Z. 30–49, `lib/actorMotionTrack.mjs` Z. 70–94, `src/zero/studio/facialPerformance.ts` Z. 14–89, `src/zero/studio/facialPerformance.ts` Z. 90–218

**Tests**

`tests/narrativeFaceMotion.test.ts`, `tests/advancedMotionMedia.test.mjs`, `tests/facialPerformance.test.ts`, `tests/stageLantern.test.ts`

### 12 · Physikalisch glaubwürdige Bewegungen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 33](../../ZERO_MASTER_PLAN.md#L33)

Die Gelenkberechnung begrenzt Reichweiten. Für definierte Aktionen gibt es Bodenkontakt und Fußpositionen. Für beide Übergaberichtungen wurden je 1.201 Zeitschritte auf Griff und erreichbare Armpositionen geprüft.

**Offen**

Gewichtsverlagerung, Kollisionen und Kontakte für beliebige Figuren und Requisiten sind nicht durchgängig geprüft.

**Code**

`lib/actorMotionTrack.mjs` Z. 95–114, `lib/actorMotionTrack.mjs` Z. 138–161, `lib/narrativeScene3d.ts` Z. 336–354, `src/zero/studio/stageLantern.ts` Z. 44–106, `src/zero/studio/facialPerformance.ts` Z. 49–89

**Tests**

`tests/advancedMotionMedia.test.mjs`, `tests/spatialStage.test.mjs`, `tests/stageLantern.test.ts`, `tests/facialPerformance.test.ts`

### 13 · Dynamische Kameraführung und professionelle Bildkomposition.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 34](../../ZERO_MASTER_PLAN.md#L34)

Die Kamera bleibt im Dialog auf einer Seite der Achse. Auch bei verkürzten Sprechpausen folgt sie den beiden sichtbaren Rollen. In zwei Folgen passten 27 ausgewählte Ansichten von Kopf und Körper zur vorgesehenen Rolle.

**Offen**

Die filmische Qualität der Komposition über freie Szenenfolgen braucht eine Sichtabnahme.

**Code**

`src/zero/studio/dialogueCamera.ts` Z. 13–76, `lib/localVideoCompositor.ts` Z. 812–852, `lib/narrativeScene3d.ts` Z. 324–366, `src/zero/studio/dialogueContinuity.ts` Z. 58–103

**Tests**

`tests/castFitClock.test.mjs`, `tests/narrativeScene3d.test.ts`, `tests/dialogueContinuity.test.ts`

### 14 · Filmische Beleuchtung und hochwertige visuelle Details.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 35](../../ZERO_MASTER_PLAN.md#L35)

Ort und Tageszeit steuern Lichtfarbe, Richtung, Schatten und Hintergrund. Bei 16.384 zurückgehaltenen Lichtstrahlen betrug der mittlere absolute Farbfehler des Küstenmodells 2,146 auf der Skala von 0 bis 255.

**Offen**

Detailtreue, Materialien und konsistente Beleuchtung bei allen Stilen sind offen.

**Code**

`lib/narrativeScene3d.ts` Z. 161–177, `lib/narrativeScene3d.ts` Z. 474–496, `lib/stageLandscape.ts` Z. 9–57, `src/zero/studio/coastalLight.ts` Z. 41–146

**Tests**

`tests/narrativeScene3d.test.ts`, `tests/coastalLight.test.ts`

### 15 · Automatische Bewegungs- und Kameraprompts.

**Erfüllt** · [Masterplan, Z. 36](../../ZERO_MASTER_PLAN.md#L36)

Die Regie ergänzt Kamerahinweise. Das Studio verbindet sie mit Bewegung, Ort und Referenz und schützt die erforderliche Anweisung vor Kürzung.

**Geltungsbereich**

Die geprüfte Funktion ist die Erstellung der Anweisungen. Das Ergebnis des Videomodells bleibt separat zu beurteilen.

**Code**

`server.ts` Z. 3237–3247, `lib/directorMotionPrompt.ts` Z. 20–29, `lib/directorMotionPrompt.ts` Z. 57–90, `components/FilmDirectorView.tsx` Z. 1913–1924

**Tests**

`tests/sceneClipContinuity.test.ts`, `tests/filmDirectorProduction.test.ts`

### 16 · Endframe-zu-Startframe-Kontinuität.

**Teilweise** · [Masterplan, Z. 37](../../ZERO_MASTER_PLAN.md#L37)

Bei gleicher Besetzung, gleichem Ort, gleicher Tageszeit und passendem Stil kann das letzte nutzbare Bild den nächsten Clip starten.

**Offen**

Der tatsächliche Bildanschluss über mehrere neu generierte Clips ist visuell unbestätigt.

**Code**

`lib/sceneClipContinuity.ts` Z. 21–30, `lib/sceneClipContinuity.ts` Z. 78–141, `lib/directorClipReference.ts` Z. 245–269

**Tests**

`tests/sceneClipContinuity.test.ts`

### 17 · Konsistente Figuren, Kleidung, Umgebungen und Perspektiven.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 38](../../ZERO_MASTER_PLAN.md#L38)

Das Studio verknüpft Serienrollen mit Referenzen. In 27 von 27 Stichproben beider fertigen Folgen passten Kopf und Körper zur Rolle. Es erkannte 26 von 27 bewusst vertauschten Zuordnungen. Eine blieb unklar.

**Offen**

Wechselnde Kleidung, Ortswechsel und freie Kamerawinkel sind außerhalb dieser beiden Folgen noch nicht abgenommen.

**Code**

`lib/directorClipReference.ts` Z. 171–222, `lib/narrativeScene3d.ts` Z. 324–370, `lib/sceneClipContinuity.ts` Z. 21–40, `src/zero/studio/dialogueContinuity.ts` Z. 20–103, `src/zero/memory/seriesRoles.ts` Z. 17–106

**Tests**

`tests/sceneClipContinuity.test.ts`, `tests/ensembleRenderer.test.mjs`, `tests/dialogueContinuity.test.ts`, `tests/seriesRoles.test.ts`

### 18 · Automatische Szenenaufteilung entsprechend den Modellgrenzen.

**Erfüllt** · [Masterplan, Z. 39](../../ZERO_MASTER_PLAN.md#L39)

Die Planung bestimmt die Szenenzahl für den Clipmodus anhand der Zehn-Sekunden-Grenze. Schnittlängen und Bildraster werden nochmals geprüft.

**Geltungsbereich**

Die Freigabe gilt für den integrierten LTX-Modus. Unvereinbare feste Nutzervorgaben werden zurückgewiesen.

**Code**

`server.ts` Z. 3005–3013, `server/filmDirectorProduction.ts` Z. 8–12, `lib/fullSceneProduction.ts` Z. 19–41

**Tests**

`tests/filmDirectorProduction.test.ts`, `tests/extendedLtxTimeline.test.ts`, `tests/fullSceneProduction.test.mjs`

### 19 · Intelligente Kombination verfügbarer kostenloser Video- und Animationsmodelle.

**Teilweise** · [Masterplan, Z. 40](../../ZERO_MASTER_PLAN.md#L40)

Normale und sprachgeführte Clips erhalten je nach Dialog und Referenz eigene Modellanforderungen.

**Offen**

Eine gemischte Produktion mit verifizierten kostenlosen Videomodellen und vollständiger Ausgabe steht aus.

**Code**

`src/zero/intelligence/filmMediaRouter.ts` Z. 124–154, `src/zero/intelligence/filmMediaRouter.ts` Z. 177–210, `lib/directorModelRouter.ts` Z. 36–67

**Tests**

`tests/newFilmVideoRoutes.test.mjs`, `tests/directorModelRouter.test.ts`

## Stimmen

### 20 · Natürlich klingende deutsche Stimmen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 48](../../ZERO_MASTER_PLAN.md#L48)

Jaro spricht in zwei vollständigen Folgen mit dem vorhandenen deutschen Piper-Modell Thorsten. Ida und der Erzähler haben getrennte eSpeak-NG-Stimmen.

**Offen**

Die Natürlichkeit und Verständlichkeit der drei Stimmen brauchen eine Hörabnahme. Weitere freigegebene neuronale Stimmen fehlen.

**Code**

`lib/devicePiper.ts` Z. 115–126, `lib/zeroGpuVoice.ts` Z. 30–58, `lib/localNarration.ts` Z. 49–80, `server/studioPiper.ts` Z. 16–144, `server/studioPiperWorker.mjs` Z. 21–66

**Tests**

`tests/zeroGpuVoice.test.ts`, `tests/localNarration.test.ts`, `tests/studioPiper.test.ts`

### 21 · Individuelle Stimmen für Erzähler und sämtliche Figuren.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 49](../../ZERO_MASTER_PLAN.md#L49)

Die Serienplanung schützt belegte Stimmen auch beim Aussetzen einer Rolle. Jaro, Ida und der Erzähler blieben über beide Filme getrennt. Die frühere Testserie hatte drei Folgen über zwei Staffeln.

**Offen**

Die übrigen Sprachmodelle verfügen über unterschiedliche Stimmenvorräte. Eine eigene Stimme je Rolle ist nicht für jede Besetzung gesichert.

**Code**

`src/zero/memory/localCast.ts` Z. 35–76, `src/zero/memory/directorCastVoices.ts` Z. 12–66, `server.ts` Z. 3180–3202, `src/zero/memory/seriesRoles.ts` Z. 17–106, `src/zero/memory/localCast.ts` Z. 35–109

**Tests**

`tests/localCastProduction.test.ts`, `tests/directorCastVoices.test.mjs`, `tests/seriesRoles.test.ts`, `tests/studioPiper.test.ts`

### 22 · Tiefe, düstere Erzählerstimmen für geeignete Genres.

**Teilweise** · [Masterplan, Z. 50](../../ZERO_MASTER_PLAN.md#L50)

Bei Mystery und Thriller gibt es dunkle Erzählvorgaben. Der Prüfer warnt vor auffällig hoher Grundfrequenz.

**Offen**

Ob die erzeugte Stimme wirklich tief und genretypisch klingt, ist unbestätigt.

**Code**

`lib/narratorDirection.ts` Z. 80–103, `lib/narratorRegisterReview.ts` Z. 55–63

**Tests**

`tests/narratorRegisterReview.test.mjs`, `tests/narratorLineDirection.test.ts`

### 23 · Emotionale Betonung, Flüstern, Angst, Trauer, Wut, Aufregung und Spannung.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 51](../../ZERO_MASTER_PLAN.md#L51)

Sechs Spielanweisungen beeinflussen den Vortrag in der lokalen Dialogproduktion. Die Anweisungen selbst bleiben aus Sprechtext und Untertiteln heraus.

**Offen**

Für Flüstern und die gesamte Gefühlspalette fehlt ein hörbarer Vergleich derselben Rolle.

**Code**

`lib/narratorDirection.ts` Z. 133–156, `src/zero/memory/localCast.ts` Z. 101–109, `lib/zeroGpuVoice.ts` Z. 51–59, `server/offlineRoleDirection.ts` Z. 13–91, `server/studioPiperWorker.mjs` Z. 42–66

**Tests**

`tests/castDialogueDirection.test.mjs`, `tests/voicePerformance.test.ts`, `tests/studioPiper.test.ts`, `tests/dialogueDraft.test.ts`

### 24 · Dynamische Lautstärke und natürliche Sprechgeschwindigkeit.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 52](../../ZERO_MASTER_PLAN.md#L52)

Der Mix verändert Lautstärkeverläufe und begrenzt die notwendige Beschleunigung langer Dialoge. Der Zeitabgleich bindet die Stimme an die passende Aufnahme im Szenenton.

**Offen**

Die natürliche Sprechgeschwindigkeit muss an unterschiedlichen Stimmen und Textlängen gehört werden.

**Code**

`lib/voicePerformance.ts` Z. 5–28, `lib/voicePerformance.ts` Z. 43–73, `lib/voiceScenePlanning.ts` Z. 65–85, `lib/fitVoiceAudioBuffer.ts` Z. 5–139, `src/zero/studio/speechClock.ts` Z. 13–61

**Tests**

`tests/voicePerformance.test.ts`, `tests/voiceScenePlanning.test.ts`, `tests/speechClock.test.ts`

### 25 · Automatische Sprachregie entsprechend der Handlung.

**Erfüllt** · [Masterplan, Z. 53](../../ZERO_MASTER_PLAN.md#L53)

Szenenhandlung, Genre und einzelne Dialoghinweise bestimmen automatisch die Regie. Textbezogene Anweisungen haben Vorrang.

**Geltungsbereich**

Geprüft ist die Auswahl der Regie. Die Wirkung der Stimme gehört zu 20 bis 24.

**Code**

`lib/narratorDirection.ts` Z. 80–126, `lib/narratorDirection.ts` Z. 142–156, `server.ts` Z. 3194–3207

**Tests**

`tests/narratorLineDirection.test.ts`, `tests/castDialogueDirection.test.mjs`

### 26 · Durchgängige Sprachausgabe ohne unbeabsichtigte Lücken.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 54](../../ZERO_MASTER_PLAN.md#L54)

In drei 80-Sekunden-Filmen waren 36 von 36 Sprechabschnitten messbar. Die größte ermittelte Zeitverschiebung betrug 0 ms. Für die zwei neuen Filme bestätigte der Vergleich mit dem fertigen AAC-Ton weitere 35 von 35 Zeilen. Der größte gemessene Versatz war in WebKit 21,38 ms und in Chromium 0 ms.

**Offen**

Die lückenlose Wiedergabe über beliebige lange Projekte und Wiederaufnahmen ist offen.

**Code**

`lib/filmCastAudio.ts` Z. 133–184, `lib/voiceScenePlanning.ts` Z. 53–110, `lib/castDialogueGap.mjs` Z. 21–35, `src/zero/studio/dialogueInspection.ts` Z. 23–145, `src/zero/studio/inspectDialogueMovie.ts` Z. 64–145

**Tests**

`tests/castTimeline.test.mjs`, `tests/voiceScenePlanning.test.ts`, `tests/filmVoiceResume.test.ts`, `tests/dialogueInspection.test.ts`

### 27 · Natürliche Aussprache und Dialogübergänge.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 55](../../ZERO_MASTER_PLAN.md#L55)

Explizite deutsche Uhrzeiten werden für die Sprache aufbereitet. Sprecherwechsel, Satzzeichen und Regie beeinflussen die Pausen. Die deutsche Piper-Rolle akzeptiert nur passende, eindeutig zugeordnete und für die lokale Verarbeitung geeignete Zeilen.

**Offen**

Die Aussprache von Eigennamen, Fremdwörtern und komplexen Dialogen braucht eine Hörprüfung.

**Code**

`lib/sceneSpeech.ts` Z. 49–69, `lib/castDialogueGap.mjs` Z. 21–35, `src/zero/studio/piperPronunciation.mjs` Z. 6–39, `server/studioPiper.ts` Z. 54–98

**Tests**

`tests/sceneSpeech.test.ts`, `tests/castDialogueGap.test.mjs`, `tests/studioPiper.test.ts`

### 28 · Vermeidung stummer, abgeschnittener, verzerrter oder monotoner Aufnahmen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 56](../../ZERO_MASTER_PLAN.md#L56)

Der Mix erkennt stumme und unbrauchbare Signale, bewertet Spitzen und korrigiert Pegel. Alle 35 neuen Sprechzeilen waren im fertigen Filmton wiederzufinden.

**Offen**

Abgeschnittene Wörter, störende Verzerrungen und Monotonie lassen sich durch diese Messungen nicht sicher ausschließen.

**Code**

`lib/voicePcmQuality.ts` Z. 11–35, `lib/filmCastAudio.ts` Z. 138–173, `lib/voiceLevelCorrection.ts` Z. 40–80, `src/zero/studio/dialogueInspection.ts` Z. 23–145, `src/zero/studio/inspectDialogueMovie.ts` Z. 64–145

**Tests**

`tests/castLoudness.test.mjs`, `tests/voiceLevelCorrection.test.mjs`, `tests/filmCastAudio.test.ts`, `tests/dialogueInspection.test.ts`

### 29 · Automatische kostenlose Sprachmodellwahl.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 57](../../ZERO_MASTER_PLAN.md#L57)

AUTO prüft lokale Stimmen und freigegebene Mehrstimmenwege. Es wählt nur eine zulässige Route und stoppt bei fehlender Eignung. Eine bereits belegte optionale Thorsten-Rolle wird nur nach Bestätigung erneut eingesetzt.

**Geltungsbereich**

Die Entscheidungslogik ist erfüllt. Die aktuelle Verfügbarkeit einzelner Modelle bleibt separat zu prüfen.

**Code**

`lib/intelligentModelRouter.ts` Z. 25–36, `src/zero/intelligence/filmMediaRouter.ts` Z. 51–99, `components/FilmDirectorView.tsx` Z. 1250–1273, `server/studioPiper.ts` Z. 16–42, `src/zero/memory/localCast.ts` Z. 35–76

**Tests**

`tests/voiceModelSelection.test.ts`, `tests/filmMediaRouter.test.mjs`, `tests/studioPiper.test.ts`, `tests/seriesRoles.test.ts`

### 30 · Permanente Speicherung und Wiederverwendung fertiger Aufnahmen.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 58](../../ZERO_MASTER_PLAN.md#L58)

Gespeicherte Takes sind an Text, Stimme und Rolle gebunden. Beim Fortsetzen prüft ZERO die Aufnahme und verwendet passende Archivdaten erneut. Für Jaro und Ida ist je eine übernommene Aufnahme in den zwei neuen Neon-Paketen bytegleich.

**Geltungsbereich**

Gilt für erfolgreich gespeicherte Aufnahmen innerhalb der Projektgrenzen. Ein abgelehnter Speichervorgang erzeugt keine Garantie.

**Code**

`server/localCastArchive.ts` Z. 57–95, `lib/localCastProduction.ts` Z. 29–79, `server.ts` Z. 3203–3217, `lib/voiceCheckpoint.ts` Z. 46–72, `src/zero/memory/seriesRoles.ts` Z. 69–106, `src/zero/workspace/SeriesCastPanel.tsx` Z. 29–100

**Tests**

`tests/localCastProduction.test.ts`, `tests/archiveVoiceIntegration.test.ts`, `tests/voiceCheckpoint.test.ts`, `tests/seriesRoles.test.ts`

## Figuren und Lippenbewegung

### 31 · Automatische Zuordnung von Figuren, Stimmen und Dialogaufnahmen.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 64](../../ZERO_MASTER_PLAN.md#L64)

Die Rollenliste ordnet Sprecher und sichtbare Figuren getrennt zu. Beim Speichern werden Text, Sprecher, Aufnahme und Prüfsumme abgeglichen. Eine geänderte Besetzung oder doppelt belegte Stimme verhindert die ungeprüfte Übernahme.

**Geltungsbereich**

Bei uneindeutiger Zuordnung stoppt die Verarbeitung. Die Funktion erfindet keine Rolle.

**Code**

`server/offlineRoleDirection.ts` Z. 68–91, `server/localCastArchive.ts` Z. 75–98, `lib/directorVoiceTools.ts` Z. 89–113, `src/zero/memory/seriesRoles.ts` Z. 17–67, `src/zero/memory/localCast.ts` Z. 35–99

**Tests**

`tests/offlineRoleDirection.test.ts`, `tests/localCastProduction.test.ts`, `tests/directorVoiceTools.test.ts`, `tests/seriesRoles.test.ts`, `tests/studioPiper.test.ts`

### 32 · Audiogesteuerte Figurenanimation.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 65](../../ZERO_MASTER_PLAN.md#L65)

Die Aufnahme steuert Kiefer, Lippen und Mundöffnung in 3D. Bestätigte Lautzeiten der neuronalen Stimme oder das Spektrum der lokalen Aufnahme bestimmen die Bewegung. Stille stoppt die Artikulation.

**Geltungsbereich**

Belegt für die lokalen Ein- und Zweifiguren-Szenen mit geprüfter Zeitspur.

**Code**

`lib/castActorFrames.mjs` Z. 16–72, `lib/localVideoCompositor.ts` Z. 813–852, `lib/narrativeScene3d.ts` Z. 328–344, `src/zero/studio/speechClock.ts` Z. 13–61, `src/zero/studio/speechSpectrum.ts` Z. 83–136, `src/zero/studio/facialPerformance.ts` Z. 90–218

**Tests**

`tests/castActorFrames.test.mjs`, `tests/ensembleRenderer.test.mjs`, `tests/castFitClock.test.mjs`, `tests/speechClock.test.ts`, `tests/speechSpectrum.test.ts`, `tests/facialPerformance.test.ts`

### 33 · Lippensynchronisation anhand vollständiger Sprachaufnahmen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 66](../../ZERO_MASTER_PLAN.md#L66)

Für Jaro verwendet ZERO die Lautzeiten der Aufnahme nach Abgleich mit dem Szenenton. Bei 86 von 90 ausgewählten Bildern passte die Öffnung zur erwarteten Lautgruppe. Andere lokale Stimmen nutzen eine Schätzung aus dem Tonsignal.

**Offen**

Vier Bilder sind unklar. Eine vollständige Prüfung aller Laute, Stimmen und Einstellungen fehlt.

**Code**

`lib/dialogueVisemes.ts` Z. 28–117, `lib/castActorFrames.mjs` Z. 16–66, `lib/localVideoCompositor.ts` Z. 813–851, `src/zero/compiler/lipSyncPlan.ts` Z. 32–72, `src/zero/studio/piperPronunciation.mjs` Z. 40–80, `src/zero/studio/speechClock.ts` Z. 13–61, `src/zero/studio/speechSpectrum.ts` Z. 83–136, `src/zero/studio/dialoguePixels.ts` Z. 7–115

**Tests**

`tests/dialogueVisemes.test.mjs`, `tests/castFitClock.test.mjs`, `tests/directorSpeechShot.test.mjs`, `tests/studioPiper.test.ts`, `tests/speechClock.test.ts`, `tests/speechSpectrum.test.ts`, `tests/dialogueInspection.test.ts`

### 34 · Emotionale Gesichtsausdrücke und natürliche Mundbewegungen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 67](../../ZERO_MASTER_PLAN.md#L67)

Der lokale 3D-Dialog verändert Blick, Lider, Brauen, Kiefer und Lippen entsprechend der Szene und der Sprechbewegung.

**Offen**

Natürliche Artikulation und erkennbare Emotionen über längere Einstellungen sind offen.

**Code**

`lib/actorFaceTrack.mjs` Z. 8–49, `lib/narrativeScene3d.ts` Z. 444–470, `src/zero/studio/facialPerformance.ts` Z. 14–48, `src/zero/studio/facialPerformance.ts` Z. 90–218

**Tests**

`tests/narrativeFaceMotion.test.ts`, `tests/dialogueVisemes.test.mjs`, `tests/facialPerformance.test.ts`, `tests/speechSpectrum.test.ts`

### 35 · Konsistentes Aussehen über sämtliche Szenen und Episoden.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 68](../../ZERO_MASTER_PLAN.md#L68)

Die drei Testfolgen behalten die Figurenkennungen. Gespeicherte Erscheinungsmerkmale und Rollenanker fließen in die Bildgestaltung ein. Die neuen Folgen liefern 27 passende Bildproben bei zwei verknüpften Rollen.

**Offen**

Es fehlt der Bildvergleich über beliebige Perspektiven, Staffeln und generierte Clips.

**Code**

`src/zero/memory/directorCastAnchors.mjs` Z. 30–64, `lib/narrativeScene3d.ts` Z. 328–370, `src/zero/studio/dialogueContinuity.ts` Z. 20–103, `src/zero/workspace/SeriesCastPanel.tsx` Z. 8–100

**Tests**

`tests/directorCastAnchorsIntegration.test.mjs`, `tests/narrativeScene3d.test.ts`, `tests/dialogueContinuity.test.ts`, `tests/seriesRoles.test.ts`

### 36 · Intelligente Planung von Mehrpersonendialogen.

**Erfüllt** · [Masterplan, Z. 69](../../ZERO_MASTER_PLAN.md#L69)

ZERO plant benannte Dialoge, sichtbare und unsichtbare Sprecher sowie Pausen beim Rollenwechsel. Drei Stimmen wurden gemeinsam exportiert.

**Geltungsbereich**

Geprüft sind nacheinander gesprochene Zeilen im unterstützten Szenenrahmen.

**Code**

`server/offlineRoleDirection.ts` Z. 68–91, `lib/castDialogueGap.mjs` Z. 21–39, `lib/filmCastAudio.ts` Z. 82–128

**Tests**

`tests/offlineRoleDirection.test.ts`, `tests/castDialogueDirection.test.mjs`, `tests/castDialogueGap.test.mjs`

### 37 · Passende Perspektivwechsel zwischen sprechenden Figuren.

**Erfüllt** · [Masterplan, Z. 70](../../ZERO_MASTER_PLAN.md#L70)

In beiden Testläufen erkannte die Kamera in allen 48 Szenenvarianten beide Sprecherfenster, auch bei zeitlich angepassten Aufnahmen.

**Geltungsbereich**

Geprüft für den lokalen Dialog zweier sichtbarer Figuren. Bei kurzer, fremder oder unsicherer Sprache bleibt die gemeinsame Ansicht.

**Code**

`src/zero/studio/dialogueCamera.ts` Z. 13–76, `lib/castTimeline.mjs` Z. 82–147, `lib/localVideoCompositor.ts` Z. 818–848

**Tests**

`tests/castFitClock.test.mjs`, `tests/narrativeScene3d.test.ts`

### 38 · Prüfung von Audio- und Videodauer sowie Sprecherzuordnung.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 71](../../ZERO_MASTER_PLAN.md#L71)

Vor dem Export werden Rollensignatur, hörbare Zeitfenster und die benötigten Bild- und Clipdauern abgeglichen. Der neue Vergleich nach dem Export fand die 35 erwarteten Zeilen im fertigen Ton und bestätigte 27 Rollenbilder. Der ZIP-Test kann für die vier offenen Proben direkt die zugehörige Originalzeile abspielen.

**Geltungsbereich**

Das Prüfergebnis gilt für die getesteten Ausschnitte. Der weitergehende Vergleich der Mundstellungen steht unter Punkt 84.

**Code**

`lib/directorVoiceTools.ts` Z. 89–129, `lib/directorVoiceTools.ts` Z. 146–178, `lib/fullSceneProduction.ts` Z. 46–57, `src/zero/studio/dialogueInspection.ts` Z. 23–145, `src/zero/studio/inspectDialogueMovie.ts` Z. 64–145, `src/zero/workspace/DialogueCheckPanel.tsx` Z. 52–163

**Tests**

`tests/directorVoiceTools.test.ts`, `tests/fullSceneProduction.test.mjs`, `tests/dialogueInspection.test.ts`, `tests/dialogueContinuity.test.ts`

### 39 · Verwendung persistenter Charakterreferenzen.

**Erfüllt** · [Masterplan, Z. 72](../../ZERO_MASTER_PLAN.md#L72)

Gespeicherte Porträts, passende Archivbilder und sortierte Gruppenreferenzen stehen dem Director erneut zur Verfügung.

**Geltungsbereich**

Die Wiederverwendung ist geprüft. Die optische Übereinstimmung des Ergebnisses gehört zu Punkt 35.

**Code**

`lib/directorClipReference.ts` Z. 171–228, `lib/directorClipReference.ts` Z. 245–319, `components/FilmDirectorView.tsx` Z. 2117–2130

**Tests**

`tests/sceneClipContinuity.test.ts`, `tests/directorPortraitIdentity.test.ts`

## Ton und Musik

### 40 · Handlungsspezifische Hintergrundmusik.

**Teilweise** · [Masterplan, Z. 80](../../ZERO_MASTER_PLAN.md#L80)

Mit der Regiezeile „Filmmusik: Auto“ wählt die lokale Musikplanung Stimmung und Tempo aus der Idee. Bestätigte Audiodaten gelangen in den Mix.

**Offen**

Ein kurzes wiederholtes Thema reagiert noch nicht dynamisch auf jeden Wendepunkt.

**Code**

`src/zero/studio/directorScore.ts` Z. 11–35, `lib/localMusicPlan.ts` Z. 16–51, `lib/directorScore.ts` Z. 47–76

**Tests**

`tests/studioMusic.test.ts`, `tests/projectSoundtrack.test.ts`

### 41 · Atmosphärische Umgebungsgeräusche.

**Erfüllt** · [Masterplan, Z. 81](../../ZERO_MASTER_PLAN.md#L81)

Regen und Wind laufen als überblendete Geräuschschleifen auch über Szenengrenzen. Zeitfenster und Stille beenden sie gezielt.

**Geltungsbereich**

Erfüllt für die beiden eingebauten Atmosphären.

**Code**

`lib/sceneSound.ts` Z. 138–191, `lib/localVideoCompositor.ts` Z. 864–917

**Tests**

`tests/sceneSound.test.ts`

### 42 · Schritte, Regen, Wind, Türen, Herzschlag und Spannungseffekte.

**Erfüllt** · [Masterplan, Z. 82](../../ZERO_MASTER_PLAN.md#L82)

Zeitmarken steuern lokale Effekte. In der dritten Folge endet die Regenanweisung bei Sekunde fünf und die Filmlänge bleibt bei 80 Sekunden.

**Geltungsbereich**

Spannung entsteht über Herzklopfen, Donner und Akzente. Der Höreindruck ist eine eigene Abnahme.

**Code**

`lib/sceneSound.ts` Z. 30–45, `lib/sceneSound.ts` Z. 93–130, `lib/productionSpecification.ts` Z. 40–63, `server/offlineFilmDraft.ts` Z. 152–174

**Tests**

`tests/sceneSound.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`, `tests/productionSpecification.test.ts`, `tests/offlineFilmDraft.test.ts`

### 43 · Individuelle Geräusche entsprechend Umgebung und Handlung.

**Teilweise** · [Masterplan, Z. 83](../../ZERO_MASTER_PLAN.md#L83)

Der Tonplan erkennt benannte Ereignisse, Richtung, Verneinung und Zeitangaben je Szene.

**Offen**

Auf neun Typen und acht Einsätze je Szene begrenzt. Freie Geräusche für neue Umgebungen fehlen.

**Code**

`lib/sceneSound.ts` Z. 47–80, `lib/sceneSound.ts` Z. 93–130, `lib/localVideoCompositor.ts` Z. 868–917

**Tests**

`tests/sceneSound.test.ts`

### 44 · Automatische zeitliche Zuordnung sämtlicher Audioelemente.

**Teilweise** · [Masterplan, Z. 84](../../ZERO_MASTER_PLAN.md#L84)

Der Schnitt ordnet Geräusche und Sprache Szenen zu. Eigene Zeitangaben in Ton- und Dialogzeilen verändern die Filmvorgaben nicht.

**Offen**

Eine nicht beschriebene Bewegung im Bild löst noch keinen bildgenauen Ton aus.

**Code**

`lib/localVideoCompositor.ts` Z. 793–818, `lib/localVideoCompositor.ts` Z. 906–938, `lib/sceneSound.ts` Z. 93–130, `lib/productionSpecification.ts` Z. 40–63

**Tests**

`tests/sceneSound.test.ts`, `tests/productionSpecification.test.ts`, `tests/videoAudioMix.test.ts`, `tests/productionTimelineIntegration.test.ts`

### 45 · Dynamischer professioneller Audiomix.

**Teilweise** · [Masterplan, Z. 85](../../ZERO_MASTER_PLAN.md#L85)

Verstärkungskurven, Sprachkorrektur und eine gemeinsame Spitzenreserve berücksichtigen überlagerte Spuren.

**Offen**

Für professionelle Mischqualität fehlen unabhängige Messungen und Hörabnahmen am fertigen Film.

**Code**

`lib/localVideoCompositor.ts` Z. 926–938, `lib/voiceLevelCorrection.ts` Z. 40–94, `lib/masterAudioHeadroom.ts` Z. 47–82

**Tests**

`tests/masterAudioHeadroom.test.mjs`, `tests/voiceLevelCorrection.test.mjs`, `tests/castLoudness.test.mjs`

### 46 · Automatisches Ducking und Dialogpriorität.

**Erfüllt** · [Masterplan, Z. 86](../../ZERO_MASTER_PLAN.md#L86)

Gemessene Sprachintervalle senken Musik und Effekte automatisch ab. In belegten Sprechpausen fährt die Lautstärke wieder hoch.

**Geltungsbereich**

Getestet auch für überlappende Rampen und Filmgrenzen.

**Code**

`lib/videoAudioMix.ts` Z. 200–257, `lib/videoAudioEnvelope.ts` Z. 6–56, `lib/localVideoCompositor.ts` Z. 864–868, `lib/localVideoCompositor.ts` Z. 917–928

**Tests**

`tests/speechDuckSpans.test.mjs`, `tests/videoAudioEnvelope.test.ts`

### 47 · Lautheitsnormalisierung und Übersteuerungsschutz.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 87](../../ZERO_MASTER_PLAN.md#L87)

Rollenpegel werden angeglichen. Der Export schätzt gemeinsame Spitzen und senkt bei Bedarf alle Spuren ab. Die fertigen kleinen Filme wurden unabhängig mit −18,9 und −19,1 LUFS sowie jeweils −1,1 dBTP gemessen.

**Offen**

Die integrierte Lautheit und der tatsächliche Spitzenpegel müssen in der automatischen Endabnahme noch auf einen festgelegten Zielbereich gebracht werden.

**Code**

`lib/castLoudness.mjs` Z. 3–46, `lib/masterAudioHeadroom.ts` Z. 47–82, `lib/localVideoCompositor.ts` Z. 928–938, `src/zero/studio/dialogueInspection.ts` Z. 23–145, `src/zero/studio/compactMp4.ts` Z. 58–172

**Tests**

`tests/castLoudness.test.mjs`, `tests/masterAudioHeadroom.test.mjs`, `tests/voiceLevelCorrection.test.mjs`, `tests/dialogueInspection.test.ts`, `tests/captionChanges.test.ts`

### 48 · Synchronisation von Sprache, Musik, Geräuschen, Video und Untertiteln.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 88](../../ZERO_MASTER_PLAN.md#L88)

Bildraster, Audioeinsätze, Sprechfenster und Untertitel nutzen denselben Szenenplan. Pausen korrigieren Textwechsel. Bei den beiden neuen Kopien passten die Schriftbilder aller 54 Einblendungen und die Lücken zu den Bildzeiten der SRT-Dateien.

**Offen**

Der Vergleich erfasst Textflächen und Zeitfenster. Wortgrenzen und die Abstimmung aller Spuren über 20 Minuten auf einem iPhone sind offen.

**Code**

`lib/localVideoCompositor.ts` Z. 797–815, `lib/localVideoCompositor.ts` Z. 967–979, `lib/videoSubtitles.ts` Z. 28–96, `src/zero/studio/captionChanges.ts` Z. 6–67, `src/zero/studio/compareCaptions.ts` Z. 40–135

**Tests**

`tests/productionTimelineIntegration.test.ts`, `tests/videoSubtitles.test.ts`, `tests/captionPauseSnap.test.mjs`, `tests/videoAudioEnvelope.test.ts`, `tests/captionChanges.test.ts`, `tests/compareCaptions.test.ts`

## Serien und Kontinuität

### 49 · Serien, Staffeln, Episoden, Szenen und Takes.

**Teilweise** · [Masterplan, Z. 96](../../ZERO_MASTER_PLAN.md#L96)

Staffel und Folge sind im Plan eigene Felder. Projekte öffnen sich über ihre Folge. Die Regie führt Szenenfassungen und Rollenaufnahmen.

**Offen**

Die Staffel hat noch keinen eigenen Bereich zur Verwaltung aller Takes. Ältere Projekte nutzen Nummern im Text.

**Code**

`src/zero/memory/seriesPlan.ts` Z. 100–149, `src/zero/workspace/SeriesPlanPanel.tsx` Z. 118–177, `server/filmDirection.ts` Z. 226–248, `src/zero/memory/roleTakeIdentity.ts` Z. 38–61

**Tests**

`tests/seriesPlan.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`, `tests/filmDirection.test.ts`, `tests/roleTakeIdentity.test.ts`

### 50 · Permanentes Seriengedächtnis.

**Erfüllt** · [Masterplan, Z. 97](../../ZERO_MASTER_PLAN.md#L97)

Die Serie speichert Wissen, Ereignisse und Szenenfassungen. Alle 122 Projektverknüpfungen und Fassungen überstanden den Neon-Rücklesetest und lokale PostgreSQL-Neustarts.

**Geltungsbereich**

Gilt für gespeicherte Serien. Die Regie erhält einen Auszug. Vollständigkeit des produktiven Medienarchivs wird hier separat behandelt.

**Code**

`src/routes/continuity.ts` Z. 83–118, `server/filmDirection.ts` Z. 194–216, `server/filmDirection.ts` Z. 226–249, `server/persistence.ts` Z. 145–245

**Tests**

`tests/continuityRoutes.test.ts`, `tests/filmDirection.test.ts`, `tests/directorContinuityMemory.test.ts`, `tests/seriesPlan.test.ts`

### 51 · Langfristige Handlungsplanung.

**Teilweise** · [Masterplan, Z. 98](../../ZERO_MASTER_PLAN.md#L98)

Bis zu 24 Handlungsbögen verbinden Auslöser, Wendepunkt und Auflösung über Staffeln. Der Plan ist als kleine Datei übertragbar.

**Offen**

Ein Mensch legt die Wendepunkte fest und bestätigt die nächste Folge. Eine eigenständige Planung beliebiger Langzeitgeschichten fehlt.

**Code**

`src/zero/memory/seriesPlan.ts` Z. 34–98, `src/zero/memory/seriesPlan.ts` Z. 100–182, `src/zero/workspace/SeriesPlanPanel.tsx` Z. 63–175, `src/routes/continuity.ts` Z. 84–104

**Tests**

`tests/seriesPlan.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`, `tests/continuityRoutes.test.ts`

### 52 · Charakterentwicklung und Beziehungen.

**Teilweise** · [Masterplan, Z. 99](../../ZERO_MASTER_PLAN.md#L99)

Figurenbögen sammeln Auftritte, Wissen und Emotionshinweise. Beziehungen können gespeichert und dramaturgisch ausgewertet werden.

**Offen**

Eine nachvollziehbare automatische Weiterentwicklung jeder Beziehung über Staffeln fehlt.

**Code**

`server/storySupervisor.ts` Z. 151–214, `src/routes/continuity.ts` Z. 136–138, `server/storySupervisorAI.ts` Z. 70–95

**Tests**

`tests/storySupervisor.test.ts`, `tests/storySupervisorAI.test.ts`, `tests/continuityRoutes.test.ts`

### 53 · Konsistente Figuren, Kleidung, Stimmen und Orte.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 100](../../ZERO_MASTER_PLAN.md#L100)

Mara und Leif behalten ihre Kennungen und Stimmen über drei Folgen. Die Regie nutzt gespeicherte Figurenmerkmale und wiederkehrende Orte. Bei Ida und Jaro bestätigten zwei Folgen dieselben wiederkehrenden Aufnahmen und 27 passende Ansichten.

**Offen**

Keine umfassende Sicht- und Hörprüfung von Kostüm, Stimme und Schauplatz über beliebige Folgen.

**Code**

`src/zero/memory/directorCastVoices.ts` Z. 12–77, `server/directorContinuityMemory.ts` Z. 46–102, `server/filmDirection.ts` Z. 204–214, `src/zero/memory/directorCastAnchors.mjs` Z. 30–64, `src/zero/memory/seriesRoles.ts` Z. 17–106, `src/zero/studio/dialogueContinuity.ts` Z. 20–103

**Tests**

`tests/directorCastVoices.test.mjs`, `tests/directorCastAnchorsIntegration.test.mjs`, `tests/directorContinuityMemory.test.ts`, `tests/seriesRoles.test.ts`, `tests/dialogueContinuity.test.ts`

### 54 · Chronologische Ereignisverwaltung.

**Erfüllt** · [Masterplan, Z. 101](../../ZERO_MASTER_PLAN.md#L101)

Ereignisse werden mit Zeitpunkt erfasst, geändert und chronologisch in die Serienregie übernommen. Wissen wird zeitlich geprüft.

**Geltungsbereich**

Gilt für datierte Ereignisse. Eine nicht eingetragene Rückblende kann nicht automatisch datiert werden.

**Code**

`src/routes/continuity.ts` Z. 142–148, `server/filmDirection.ts` Z. 199–212, `server/storySupervisor.ts` Z. 125–139

**Tests**

`tests/continuity.test.ts`, `tests/continuityRoutes.test.ts`, `tests/filmDirection.test.ts`

### 55 · Geheimnisse, Charakterwissen und dramaturgische Entwicklung.

**Teilweise** · [Masterplan, Z. 102](../../ZERO_MASTER_PLAN.md#L102)

Der Plan gibt nur die fälligen Texte an die Regie. Im Test bleibt das Hafenbuch bis zur dritten Folge verborgen. Wissen wird gegen Ereigniszeiten geprüft.

**Offen**

Ob eine Figur in jedem Dialog nur das Richtige wissen kann, bleibt in freier Sprache offen.

**Code**

`server/continuity.ts` Z. 12–34, `server/filmDirection.ts` Z. 119–179, `src/zero/memory/seriesPlan.ts` Z. 140–159, `server/storySupervisor.ts` Z. 217–251

**Tests**

`tests/seriesPlan.test.ts`, `tests/storySupervisor.test.ts`, `tests/filmDirection.test.ts`, `tests/continuity.test.ts`

### 56 · Automatische Erkennung von Handlungswidersprüchen.

**Teilweise** · [Masterplan, Z. 103](../../ZERO_MASTER_PLAN.md#L103)

Die Regie blockiert bekannte Konflikte wie Auftritte nach dem Tod und widersprüchliche Identitäten.

**Offen**

Die Regeln erfassen definierte Fälle. Freie Kausalwidersprüche im Drehbuch bleiben ungeprüft.

**Code**

`server/filmDirection.ts` Z. 27–104, `server.ts` Z. 3049–3050, `server/storySupervisor.ts` Z. 226–257

**Tests**

`tests/filmDirection.test.ts`, `tests/storySupervisor.test.ts`, `tests/continuityRoutes.test.ts`

### 57 · Intelligente Fortsetzung vorheriger Episoden.

**Teilweise** · [Masterplan, Z. 104](../../ZERO_MASTER_PLAN.md#L104)

Der nächste freie Eintrag berücksichtigt frühere Projekte und begonnene Folgen. Die Testserie wechselt von Staffel 1 Folge 2 zu Staffel 2 Folge 1.

**Offen**

Die Handlung der Testserie ist vorgegeben. Eine selbstständige Fortsetzung mit überzeugender Dramaturgie bleibt offen.

**Code**

`src/zero/memory/seriesPlan.ts` Z. 100–160, `server/filmDirection.ts` Z. 119–179, `server.ts` Z. 3039–3071, `src/zero/studio/harborSeries.ts` Z. 6–39

**Tests**

`tests/seriesPlan.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`, `tests/filmDirection.test.ts`, `tests/directorContinuityMemory.test.ts`

### 58 · Automatische Übernahme gespeicherter Prompts und Regie-Einstellungen.

**Erfüllt** · [Masterplan, Z. 105](../../ZERO_MASTER_PLAN.md#L105)

Beim Öffnen stellt ZERO Originalidee, Genre, Dauer, Figur, Modus, Stimmen und Musikoptionen wieder her.

**Geltungsbereich**

Ältere Projekte ohne Originaltext werden gekennzeichnet. Zustimmungen zu Übertragungen werden bewusst neu verlangt.

**Code**

`lib/directorProjectForm.ts` Z. 37–59, `components/FilmDirectorView.tsx` Z. 600–626

**Tests**

`tests/directorProjectForm.test.ts`, `tests/workspaceFilmRun.test.mjs`

### 59 · Vermeidung versehentlich doppelter Episoden.

**Teilweise** · [Masterplan, Z. 106](../../ZERO_MASTER_PLAN.md#L106)

Nummern, wiederholte unnummerierte Texte und laufende Anfragen derselben Serie werden geprüft. Die Regie lehnt veraltete Pläne ab.

**Offen**

Freie Umformulierungen können doppelt sein. Die Sperre vor Arbeitsbeginn gilt je Prozess. PostgreSQL prüft beim Speichern die Revision.

**Code**

`server/filmDirection.ts` Z. 110–142, `server/filmDirection.ts` Z. 181–192, `server.ts` Z. 3034–3050, `src/zero/memory/seriesPlan.ts` Z. 149–182

**Tests**

`tests/workspaceFilmRun.test.mjs`, `tests/filmDirection.test.ts`, `tests/seriesPlan.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`

### 60 · Wiederverwendung bestehender Charakterreferenzen und Medienarchive.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 107](../../ZERO_MASTER_PLAN.md#L107)

Bekannte Figuren und exakt passende Aufnahmen können erneut verwendet werden. Text, Stimme und Rollenidentität begrenzen die Übernahme. Im Studio lassen sich die Rollen und ihre gespeicherten Stimmen vergleichen. Der direkte Vergleich beider Film-Pakete in Neon bestätigte die Wiederverwendung je einer Aufnahme von Ida und Jaro.

**Geltungsbereich**

Widersprüchliche oder veränderte Vorlagen gelten nicht als sichere Treffer.

**Code**

`server/directorContinuityMemory.ts` Z. 46–99, `src/zero/memory/directorCastVoices.ts` Z. 79–95, `src/zero/memory/localCast.ts` Z. 79–99, `lib/filmCastAudio.ts` Z. 182–214, `src/zero/memory/seriesRoles.ts` Z. 17–106, `src/zero/workspace/SeriesCastPanel.tsx` Z. 8–100

**Tests**

`tests/directorContinuityMemory.test.ts`, `tests/directorCastVoices.test.mjs`, `tests/archiveResumeIdentity.test.ts`, `tests/roleTakeIdentity.test.ts`, `tests/seriesRoles.test.ts`

## Filmstile

### 61 · Automatische Stilerkennung und Auswahl.

**Erfüllt** · [Masterplan, Z. 133](../../ZERO_MASTER_PLAN.md#L133)

Alle 15 Stilnamen haben Erkennungsregeln. Kombinationen, einfache Verneinungen und Vorrang expliziter Wünsche sind getestet.

**Geltungsbereich**

Belegt ist die Auswahl im Produktionsplan. Die tatsächliche Herstellungsweise wird separat bewertet.

**Code**

`lib/filmStyleIntent.ts` Z. 4–20, `lib/filmStyleIntent.ts` Z. 51–69, `lib/productionSpecification.ts` Z. 150–161, `server.ts` Z. 3163–3167

**Tests**

`tests/filmStyleIntent.test.ts`, `tests/productionSpecification.test.ts`

### 62 · Individuelle Produktionsstrategien.

**Teilweise** · [Masterplan, Z. 134](../../ZERO_MASTER_PLAN.md#L134)

Alle Stile liefern eigene Vorgaben zu Inszenierung, Kamera und Erzählweise. Die Szenenerstellung verwendet diese Werte.

**Offen**

Ein Regieprofil ersetzt keine technische Umsetzung jeder der 15 Produktionsarten.

**Code**

`lib/filmStyleIntent.ts` Z. 24–49, `server.ts` Z. 3077–3080, `server.ts` Z. 3239–3243

**Tests**

`tests/filmStyleIntent.test.ts`, `tests/productionSpecification.test.ts`

### 63 · Geeignete kostenlose Modelle.

**Teilweise** · [Masterplan, Z. 135](../../ZERO_MASTER_PLAN.md#L135)

Die Stilvorgabe erreicht den Bild- und Videoprompt. Die Auswahl prüft unter anderem Referenzbild, Sprache und Freigabe.

**Offen**

Die Wahl richtet sich primär nach dem Eingangsmaterial. Für jeden Stil fehlt ein praktisch abgenommenes kostenloses Modell.

**Code**

`lib/directorModelRouter.ts` Z. 42–60, `src/zero/intelligence/filmMediaRouter.ts` Z. 107–154, `lib/filmStyleIntent.ts` Z. 156–167

**Tests**

`tests/directorModelRouter.test.ts`, `tests/filmMediaRouter.test.mjs`, `tests/filmStyleIntent.test.ts`

### 64 · Stilgerechte Beleuchtung, Kameraführung und Bewegungsregie.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 136](../../ZERO_MASTER_PLAN.md#L136)

Profile setzen konkrete Kameravorgaben sowie Textanweisungen zu Licht und Bewegung. Simulationen werden kenntlich gemacht. Eine Küstenszene hat berechnetes Licht für Wasser und Himmel sowie eine auf den Dialog abgestimmte Übergabe.

**Offen**

Stilgerechtes Licht und Körperbewegung sind für alle 15 Varianten noch nicht in fertigen Filmen nachgewiesen.

**Code**

`lib/filmStyleIntent.ts` Z. 25–41, `server.ts` Z. 3239–3254, `server.ts` Z. 3286–3293, `src/zero/studio/coastalLight.ts` Z. 41–146, `src/zero/studio/facialPerformance.ts` Z. 14–89

**Tests**

`tests/filmStyleIntent.test.ts`, `tests/cinematicMotion.test.ts`, `tests/coastalLight.test.ts`, `tests/facialPerformance.test.ts`

### 65 · Charakter- und Umgebungskonsistenz.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 137](../../ZERO_MASTER_PLAN.md#L137)

Referenzbilder und Figurenmerkmale können eine Szene verbinden. Stilbrüche begrenzen die Übernahme eines alten Bildes. Bei zwei Folgen im selben Stil passen 27 Ansichten zur vorgesehenen Figur.

**Offen**

Für Stilwechsel und wechselnde Orte fehlt der Bildvergleich.

**Code**

`lib/filmStyleIntent.ts` Z. 86–105, `src/zero/memory/directorCastAnchors.mjs` Z. 30–64, `lib/directorClipReference.ts` Z. 171–228, `src/zero/studio/dialogueContinuity.ts` Z. 20–103

**Tests**

`tests/sceneClipContinuity.test.ts`, `tests/directorCastAnchorsIntegration.test.mjs`, `tests/filmStyleIntent.test.ts`, `tests/dialogueContinuity.test.ts`

### 66 · Kombination mehrerer Stile innerhalb eines Films.

**Teilweise** · [Masterplan, Z. 138](../../ZERO_MASTER_PLAN.md#L138)

Ein Film kann mehreren Stilen folgen. Pro Szene wird eine eindeutige Vorgabe übernommen, bei Mehrdeutigkeit erscheint eine Warnung.

**Offen**

Wechsel im Plan sind belegt. Ein zusammenhängender fertiger Film mit sämtlichen Stilübergängen ist noch nicht abgenommen.

**Code**

`lib/filmStyleIntent.ts` Z. 131–167, `server.ts` Z. 3286–3291

**Tests**

`tests/filmStyleIntent.test.ts`, `tests/productionSpecification.test.ts`

## Aufträge und Speicher

### 67 · Permanente Speicherung sämtlicher Eingaben.

**Teilweise** · [Masterplan, Z. 146](../../ZERO_MASTER_PLAN.md#L146)

Entwürfe und Pläne lassen sich erneut öffnen. Die Planfassung bleibt erhalten. Der Dateiaustausch bewahrte einen 240 Zeichen langen Serientitel.

**Offen**

Die Datei enthält die Handlung. Ungespeicherte Eingaben oder Medien aus allen Studios sind damit noch nicht geräteübergreifend gesichert.

**Code**

`lib/studioSession.ts` Z. 12–35, `components/FilmDirectorView.tsx` Z. 346–353, `src/zero/memory/seriesPlan.ts` Z. 67–97, `src/zero/workspace/SeriesPlanPanel.tsx` Z. 90–129

**Tests**

`tests/studioSession.test.ts`, `tests/directorDraftApi.test.ts`, `tests/seriesPlan.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`

### 68 · Projektspezifische Regie-Einstellungen.

**Erfüllt** · [Masterplan, Z. 147](../../ZERO_MASTER_PLAN.md#L147)

Das Projekt behält seine Regieoptionen. Ein übernommener Plan behält seine Fassung bis zur Bestätigung oder zum ausdrücklichen Lösen.

**Geltungsbereich**

Neue Übertragungen erfordern weiterhin eine eigene Freigabe.

**Code**

`server.ts` Z. 3312–3354, `lib/directorProjectForm.ts` Z. 37–58, `components/FilmDirectorView.tsx` Z. 600–624

**Tests**

`tests/directorProjectForm.test.ts`, `tests/directorProductionInputs.test.mjs`, `tests/seriesPlanPanel.integration.test.mjs`

### 69 · Persistente Produktionsaufträge.

**Erfüllt** · [Masterplan, Z. 148](../../ZERO_MASTER_PLAN.md#L148)

Der Server speichert einen Auftrag mit Projektstand und Reservierung vor der Ausführung. Ein späterer Abruf kann ihn zuordnen.

**Geltungsbereich**

Für registrierte Produktionsaufträge belegt. Ein lokaler Browser-Export läuft im Hintergrund nicht garantiert weiter.

**Code**

`src/zero/kernel/projectModelJob.ts` Z. 45–94, `server/studioModelExecution.ts` Z. 14–80, `server/directorClipExecution.ts` Z. 79–94

**Tests**

`tests/studioModelExecution.test.ts`, `tests/directorClipExecution.test.ts`, `tests/directorRoleExecution.test.ts`

### 70 · Automatische Mediencheckpoints.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 149](../../ZERO_MASTER_PLAN.md#L149)

Stimmen und Szenenclips werden vor der Weiterverarbeitung gesichert. Bestätigte MP4-Dateien lassen sich aus einem Speicherpunkt wieder öffnen. Bei fehlender lokaler Dateischnittstelle kann die private Vorschau einen begrenzten geprüften Export im Browser halten.

**Geltungsbereich**

Vollständige Medien werden gesichert. Für ein abgebrochenes Einzelbild gibt es keinen eigenen Speicherpunkt.

**Code**

`lib/voiceCheckpoint.ts` Z. 35–73, `lib/filmProductionPipeline.ts` Z. 231–248, `lib/videoExportCheckpoint.ts` Z. 323–355, `src/zero/memory/previewExport.ts` Z. 8–56, `lib/videoExportCheckpoint.ts` Z. 167–211

**Tests**

`tests/voiceCheckpoint.test.ts`, `tests/videoExportCheckpoint.test.ts`, `tests/productionResumeContracts.test.ts`, `tests/previewExport.test.ts`

### 71 · Fortsetzbare Modelldownloads.

**Teilweise** · [Masterplan, Z. 150](../../ZERO_MASTER_PLAN.md#L150)

Der lokale Piper-Download speichert vollständige Blöcke und prüft beim Fortsetzen die Teilantwort des Servers.

**Offen**

Diese Technik ist auf die angebundenen Dateien beschränkt. Keine allgemeine Zusage für alle Modellquellen.

**Code**

`lib/resumablePinnedDownload.ts` Z. 60–107, `lib/resumablePinnedDownload.ts` Z. 126–155, `lib/devicePiper.worker.ts` Z. 19–38

**Tests**

`tests/resumablePinnedDownload.test.ts`

### 72 · Größen-, Versions- und SHA-256-Integritätsprüfungen, soweit unterstützt.

**Erfüllt** · [Masterplan, Z. 151](../../ZERO_MASTER_PLAN.md#L151)

Beim unterstützten Modell und den Sprachwerkzeugen sind Revision, Bytezahl und SHA-256 vorgegeben. Beschädigte Daten werden verworfen.

**Geltungsbereich**

Nachweis anhand von Testdaten und festen Dateivorgaben. Kein neuer Modelldownload.

**Code**

`lib/devicePiperContract.ts` Z. 2–14, `lib/resumablePinnedDownload.ts` Z. 6–22, `lib/resumablePinnedDownload.ts` Z. 131–155

**Tests**

`tests/resumablePinnedDownload.test.ts`, `tests/piperRolloutCompatibility.test.ts`

### 73 · Globale Fortschrittsanzeige.

**Erfüllt** · [Masterplan, Z. 152](../../ZERO_MASTER_PLAN.md#L152)

Die gemeinsame Aufgabenansicht zeigt die gemeldeten Phasen und vorhandene Prozentwerte aus sechs Arbeitsbereichen.

**Geltungsbereich**

Unbekannter Fortschritt bleibt ohne erfundene Prozentangabe.

**Code**

`src/zero/kernel/taskRegistry.ts` Z. 4–18, `src/zero/kernel/taskRegistry.ts` Z. 48–55, `src/zero/workspace/TaskCenter.tsx` Z. 17–55

**Tests**

`tests/zeroTaskCenter.integration.test.mjs`, `tests/zeroCapabilityKernel.test.ts`

### 74 · Pause, Fortsetzen und Abbrechen.

**Teilweise** · [Masterplan, Z. 153](../../ZERO_MASTER_PLAN.md#L153)

Das Studio kann laufende lokale Arbeit anhalten und gespeicherte Aufträge abhängig vom Zustand abbrechen oder wieder aufnehmen.

**Offen**

Nicht jeder übermittelte Auftrag lässt sich beim Anbieter pausieren oder zurückholen.

**Code**

`src/zero/workspace/TaskCenter.tsx` Z. 29–55, `src/zero/workspace/TaskCenter.tsx` Z. 143–160, `components/FilmDirectorView.tsx` Z. 2363–2381

**Tests**

`tests/zeroTaskCenter.integration.test.mjs`, `tests/productionResumeContracts.test.ts`

### 75 · Wiederaufnahme nach Menüwechsel, Safari-Suspendierung, App-Wechsel und Neuladen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 154](../../ZERO_MASTER_PLAN.md#L154)

Der unterbrochene erste Testfilm wurde aus gespeicherten Szenen fertiggestellt. Ein Planentwurf behält beim Neuladen seine Fassung. In der privaten Vorschau ließ sich die MP4 nach Neuladen bytegleich wieder öffnen.

**Offen**

Safari-Suspendierung, Speicherbereinigung und echter App-Wechsel auf dem iPhone sind nicht vollständig abgenommen.

**Code**

`lib/studioSession.ts` Z. 36–71, `lib/filmProgressCheckpoint.ts` Z. 37–53, `src/zero/workspace/TaskCenter.tsx` Z. 107–126, `components/FilmDirectorView.tsx` Z. 3050–3063, `src/zero/memory/previewExport.ts` Z. 8–56, `lib/videoExportCheckpoint.ts` Z. 323–401

**Tests**

`tests/studioSession.test.ts`, `tests/filmProgressCheckpoint.test.mjs`, `tests/zeroTaskCenter.integration.test.mjs`, `tests/seriesPlanPanel.integration.test.mjs`, `tests/previewExport.test.ts`

### 76 · Wiederverwendung vollständig archivierter Medien.

**Erfüllt** · [Masterplan, Z. 155](../../ZERO_MASTER_PLAN.md#L155)

Exakt passende, geprüfte Medien und fertige Ausgaben können ohne neuen Generierungsauftrag übernommen werden.

**Geltungsbereich**

Bei geänderter Quelle, Rolle oder Projektrevision muss die Gültigkeit erneut geprüft werden.

**Code**

`lib/filmProductionPipeline.ts` Z. 355–389, `lib/directorClipJobs.ts` Z. 100–130, `lib/videoExportCheckpoint.ts` Z. 323–355

**Tests**

`tests/archiveResumeIdentity.test.ts`, `tests/archiveVoiceIntegration.test.ts`, `tests/videoExportCheckpoint.test.ts`

### 77 · Schutz vor doppelten GPU-Aufträgen.

**Erfüllt** · [Masterplan, Z. 156](../../ZERO_MASTER_PLAN.md#L156)

Das Studio prüft aktive Reservierungen, speichert den Auftrag und liest ihn vor dem Versand erneut. Eine konkurrierende Einreichung wird blockiert.

**Geltungsbereich**

Der Schutz gilt für die integrierten GPU-Wege. Fremde Aufträge außerhalb von ZERO sind nicht erfasst.

**Code**

`server/directorClipExecution.ts` Z. 79–94, `server/directorClipExecution.ts` Z. 122–142, `server/directorRoleExecution.ts` Z. 118–159

**Tests**

`tests/directorClipExecution.test.ts`, `tests/directorRoleExecution.test.ts`, `tests/zeroGpuVideo.test.ts`

### 78 · Prüfung unbekannter Provider-Auftragszustände vor erneuter Übermittlung.

**Erfüllt** · [Masterplan, Z. 157](../../ZERO_MASTER_PLAN.md#L157)

Ein unklarer Zustand wird gegen Auftragsprotokoll und Archiv geprüft. Ohne eindeutigen Nachweis wird nicht erneut gesendet.

**Geltungsbereich**

Sicheres Anhalten ist möglich, wenn der Anbieter keine belastbare Auskunft liefert.

**Code**

`lib/directorClipJobs.ts` Z. 109–130, `server/studioModelExecution.ts` Z. 96–118, `src/zero/memory/roleJobJournal.ts` Z. 22–56

**Tests**

`tests/studioModelExecution.test.ts`, `tests/productionResumePreflight.test.mjs`, `tests/qwenRoleRecovery.test.ts`

## Qualitätsprüfung

### 79 · Medienintegrität und Dekodierbarkeit.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 165](../../ZERO_MASTER_PLAN.md#L165)

Der MP4-Export liest echte Spur- und Sampleinformationen und lässt Bilder im Browser dekodieren. Fehler verhindern die Freigabe. Dazu kommen der Vergleich mit den Originalaufnahmen und eine optionale Sichtprüfung der Untertitelwechsel.

**Geltungsbereich**

Technische Prüfung im unterstützten Format mit Stichproben, keine Inspektion jedes Pixels.

**Code**

`lib/mp4Tracks.ts` Z. 607–630, `lib/browserVideoDecode.ts` Z. 238–295, `lib/localVideoCompositor.ts` Z. 1603–1632, `src/zero/studio/inspectDialogueMovie.ts` Z. 32–145, `src/zero/studio/compareCaptions.ts` Z. 85–135

**Tests**

`tests/mp4RealMedia.test.ts`, `tests/mp4Tracks.test.ts`, `tests/browserVideoDecode.test.ts`, `tests/dialogueInspection.test.ts`, `tests/captionReview.integration.test.mjs`

### 80 · Audioqualität und Lautheit.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 166](../../ZERO_MASTER_PLAN.md#L166)

Der Mix prüft Spitzen und Lautstärke. Ein separater Messlauf hat die Lautheit aller drei fertigen AAC-Spuren mit den kleinen Kopien verglichen. Auch bei den zwei neuen Filmen stimmen die AAC-Pakete zwischen Original und Kopie überein. Alle 35 Sprechzeilen waren messbar.

**Offen**

Die automatische Endkontrolle im Studio muss noch Programmlautheit, Verständlichkeit und hörbare Artefakte abdecken.

**Code**

`lib/voicePcmQuality.ts` Z. 11–38, `lib/voiceLevelCorrection.ts` Z. 40–94, `lib/masterAudioHeadroom.ts` Z. 47–82, `src/zero/studio/dialogueInspection.ts` Z. 23–145, `src/zero/studio/inspectDialogueMovie.ts` Z. 32–145

**Tests**

`tests/productionMediaQuality.test.ts`, `tests/voiceLevelCorrection.test.mjs`, `tests/masterAudioHeadroom.test.mjs`, `tests/dialogueInspection.test.ts`

### 81 · Bewegungsqualität und bewegungsarme Clips.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 167](../../ZERO_MASTER_PLAN.md#L167)

Das Studio prüft drei Bilder auf Bewegung. Ein separater Test dekodierte alle 1.920 Bilder je Film und Kopie und suchte nach Standbildern. In den beiden neuen Kopien gab es keine Schwarzphase ab 0,5 Sekunden und keinen Bildstillstand ab 1,5 Sekunden.

**Offen**

Eine automatische Prüfung aller Bilder im Studio und eine Bewertung von Rucklern und unnatürlichen Gelenkbewegungen fehlen.

**Code**

`lib/clipQuality.ts` Z. 37–81, `lib/clipQuality.ts` Z. 116–135, `src/zero/studio/dialogueContinuity.ts` Z. 20–103, `src/zero/studio/stageLantern.ts` Z. 44–106

**Tests**

`tests/clipQuality.test.ts`, `tests/archivedClipReview.test.ts`, `tests/dialogueContinuity.test.ts`, `tests/stageLantern.test.ts`

### 82 · Szenendauer und vollständige Videoabdeckung.

**Erfüllt** · [Masterplan, Z. 168](../../ZERO_MASTER_PLAN.md#L168)

Der Vollclip-Modus prüft für jede Szene Dauer, Zuordnung und Archivbestätigung. Bildraster und Enddauer werden verglichen.

**Geltungsbereich**

Gilt für den strengen Videomodus. Ein gekennzeichnetes Storyboard darf ohne generierte Clips auskommen.

**Code**

`lib/fullSceneProduction.ts` Z. 46–113, `lib/filmProductionPipeline.ts` Z. 369–391, `lib/filmProductionPipeline.ts` Z. 448–456

**Tests**

`tests/fullSceneProduction.test.mjs`, `tests/fullSceneClips.test.ts`, `tests/videoFramePlan.test.ts`, `tests/productionTimelineIntegration.test.ts`

### 83 · Bildfehler und Charakterkonsistenz.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 169](../../ZERO_MASTER_PLAN.md#L169)

Beim Vergleich der fertigen Bilder mit den zwei möglichen Rollenbelegungen passten 27 von 27 Stichproben. Bei bewusst vertauschten Rollen erkannte ZERO 26 Fehler. Eine weite Aufnahme blieb unklar. Kein Tausch wurde als richtig gewertet.

**Offen**

Eine lückenlose Prüfung von Gesichtern, Fingern, Kostümen und Bildfehlern über alle Bilder und freie Drehorte fehlt.

**Code**

`lib/clipQuality.ts` Z. 20–49, `lib/technicalImageGrade.ts` Z. 5–56, `src/zero/memory/directorCastAnchors.mjs` Z. 30–64, `src/zero/studio/dialogueContinuity.ts` Z. 20–103, `src/zero/workspace/DialogueCheckPanel.tsx` Z. 23–115

**Tests**

`tests/clipQuality.test.ts`, `tests/technicalImageGrade.test.ts`, `tests/directorCastAnchorsIntegration.test.mjs`, `tests/dialogueContinuity.test.ts`

### 84 · Sprecherzuordnung und Lippensynchronisation.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 170](../../ZERO_MASTER_PLAN.md#L170)

Beide Browser fanden 35 von 35 Zeilen im fertigen Filmton. Für Jaro wurden offene A- und Ä-Laute mit dem Lippenschluss bei M, B und P verglichen. WebKit, Chromium und eine getrennte Auswertung mit FFmpeg ergaben je 86 passende, vier unklare und keine eindeutig abweichende Mundstellung. Im Studio und im ZIP-Test lassen sich die vier unklaren Stellen um je zwei benachbarte Bilder erweitern. Die Messung gilt jeweils allein für das mittlere Bild.

**Offen**

Für die Abnahme weiterer Rollen fehlen Lautgruppen und verlässliche Messungen in der Totalen. Die Nachbarbilder helfen bei der Sichtprüfung. Die vier offenen Messwerte bleiben bestehen.

**Code**

`lib/castTimeline.mjs` Z. 49–94, `lib/castActorFrames.mjs` Z. 16–68, `lib/dialogueVisemes.ts` Z. 57–110, `lib/localVideoCompositor.ts` Z. 813–851, `src/zero/studio/dialogueInspection.ts` Z. 23–150, `src/zero/studio/dialoguePixels.ts` Z. 7–115, `src/zero/studio/inspectDialogueMovie.ts` Z. 64–145, `src/zero/workspace/DialogueCheckPanel.tsx` Z. 52–163, `src/zero/studio/dialogueFrames.ts` Z. 9–85, `src/zero/workspace/dialogueFrameViewer.ts` Z. 18–118

**Tests**

`tests/castTimeline.test.mjs`, `tests/castActorFrames.test.mjs`, `tests/dialogueVisemes.test.mjs`, `tests/castFitClock.test.mjs`, `tests/dialogueInspection.test.ts`, `tests/dialogueContinuity.test.ts`, `tests/speechClock.test.ts`, `tests/dialogueFrames.test.ts`, `tests/dialogueFrameViewer.integration.test.mjs`

### 85 · Audio-Video- und Untertitelsynchronisation.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 171](../../ZERO_MASTER_PLAN.md#L171)

Der neue Schnitt schützt Untertitelwechsel beim Verkleinern. Im Studio stimmten 89 und 87 ausgewählte Bilder mit der Vorlage überein. Eine unabhängige Prüfung aller 3.840 Bilder bestätigte 2.289 Textbilder und 1.551 Lücken. Der größte gemessene Versatz der Sprechzeilen war 21,38 ms.

**Offen**

Das Verfahren prüft das Schriftbild im vorgesehenen Zeitfenster. Es liest keine Wörter aus dem Bild. Die wortgenaue Langzeitprüfung auf dem iPhone steht aus.

**Code**

`lib/videoSubtitles.ts` Z. 28–96, `lib/castCaptionWindows.mjs` Z. 5–43, `lib/mp4Timeline.ts` Z. 527–548, `src/zero/studio/captionChanges.ts` Z. 6–67, `src/zero/studio/compareCaptions.ts` Z. 40–135, `src/zero/workspace/CaptionReview.tsx` Z. 31–113

**Tests**

`tests/videoSubtitles.test.ts`, `tests/captionPauseSnap.test.mjs`, `tests/mp4Timeline.test.ts`, `tests/captionChanges.test.ts`, `tests/compareCaptions.test.ts`, `tests/captionReview.integration.test.mjs`

### 86 · Beschädigte und unvollständige Medien.

**Erfüllt** · [Masterplan, Z. 172](../../ZERO_MASTER_PLAN.md#L172)

Ungültige Manifeste, beschädigte Datenblöcke, fehlende Samples und unvollständige Archivnachweise werden zurückgewiesen.

**Geltungsbereich**

Die technischen Prüfungen betreffen die unterstützten Dateitypen und gesicherten Quellnachweise.

**Code**

`lib/videoExportCheckpoint.ts` Z. 88–147, `lib/fullSceneClips.ts` Z. 92–124, `lib/localVideoCompositor.ts` Z. 1603–1617

**Tests**

`tests/videoExportCheckpoint.test.ts`, `tests/fullSceneClips.test.ts`, `tests/mp4Tracks.test.ts`

### 87 · Kontrollierte Fehlerbehebung ausschließlich betroffener Komponenten.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 173](../../ZERO_MASTER_PLAN.md#L173)

Ein betroffener Clip kann aus dem bestätigten Originalergebnis repariert werden. Szenenkorrekturen bekommen eine eigene Version. Die beiden kleinen Filme ließen sich aus den Originalen neu schneiden. Die Tonpakete blieben bytegleich. Die Prüfung lässt sich abbrechen und wiederholen.

**Offen**

Für beliebige Fehlerarten fehlt eine durchgängig gezielte Wiederherstellung. Unklare Fälle bleiben gesperrt.

**Code**

`lib/directorClipJobs.ts` Z. 141–163, `components/FilmDirectorView.tsx` Z. 2020–2048, `server.ts` Z. 3443–3451, `src/zero/studio/compactMp4.ts` Z. 77–172, `src/zero/workspace/CaptionReview.tsx` Z. 68–113

**Tests**

`tests/archiveResumeIdentity.test.ts`, `tests/projectVideoRecovery.test.ts`, `tests/filmDirection.test.ts`, `tests/captionReview.integration.test.mjs`, `tests/compactMp4Panel.integration.test.mjs`

## Produktion und Export

### 88 · Vollständige Ein-Klick-Produktion.

**Teilweise** · [Masterplan, Z. 185](../../ZERO_MASTER_PLAN.md#L185)

Der Filmstart verbindet Entwurf, Stimme, Szenen, Schnitt und Datei. Ein lokaler Testfilm hat einen eigenen direkten Start.

**Offen**

Eine beliebige Idee ist noch kein verlässlich fertiger KI-Film mit nur einem Tippen. Fehlende Ressourcen und Freigaben stoppen den Ablauf.

**Code**

`components/FilmDirectorView.tsx` Z. 1565–1587, `components/FilmDirectorView.tsx` Z. 2630–2646, `lib/filmProductionPipeline.ts` Z. 99–148, `lib/filmProductionPipeline.ts` Z. 369–391

**Tests**

`tests/filmProductionOfflineE2E.test.ts`, `tests/filmProductionPipeline.test.ts`, `tests/workspaceFilmRun.test.mjs`

### 89 · Standarddauer 80 Sekunden.

**Erfüllt** · [Masterplan, Z. 186](../../ZERO_MASTER_PLAN.md#L186)

Die Regie startet mit 80 Sekunden. Auch eine fünfsekündige Regenanweisung ändert diesen Standard nicht.

**Geltungsbereich**

Eine ausdrücklich gewählte Dauer darf den Standard ändern.

**Code**

`components/FilmDirectorView.tsx` Z. 224–242, `server.ts` Z. 2989–2999, `lib/productionSpecification.ts` Z. 40–64

**Tests**

`tests/filmProductionPipeline.test.ts`, `tests/productionSpecification.test.ts`, `tests/seriesPlanPanel.integration.test.mjs`

### 90 · Maximale Dauer 1.200 Sekunden.

**Erfüllt** · [Masterplan, Z. 187](../../ZERO_MASTER_PLAN.md#L187)

Der Produktionsplan und die Endprüfung begrenzen die Länge auf 1.200 Sekunden. Das Bildraster wird auch am Grenzwert geprüft.

**Geltungsbereich**

Bestätigt ist die Grenze. Über 120 Sekunden braucht der gesprochene Export den Aufnahmeweg. Ein echter 20-Minuten-Lauf auf dem iPhone steht aus.

**Code**

`lib/productionGraph.ts` Z. 5–12, `server/filmDirectorProduction.ts` Z. 15–19, `lib/filmProductionPipeline.ts` Z. 448–456, `src/zero/evolution/exportReadiness.ts` Z. 27–32

**Tests**

`tests/filmLimits.test.ts`, `tests/productionGraph.test.ts`, `tests/productionTimelineIntegration.test.ts`

### 91 · Automatische Szenenaufteilung.

**Erfüllt** · [Masterplan, Z. 188](../../ZERO_MASTER_PLAN.md#L188)

Fehlt ein eigener Zeitplan, teilt ZERO nach Dauer und Produktionsmodus auf. Restsekunden werden verteilt.

**Geltungsbereich**

Der Vollclip-Modus ist auf 120 Szenen und höchstens zehn Sekunden pro LTX-Clip ausgelegt.

**Code**

`server/filmDirectorProduction.ts` Z. 8–22, `server/offlineFilmDraft.ts` Z. 129–135, `server/offlineFilmDraft.ts` Z. 177–191, `src/zero/core/mediaContracts.ts` Z. 2–5

**Tests**

`tests/filmDirectorProduction.test.ts`, `tests/offlineFilmDraft.test.ts`, `tests/fullSceneProduction.test.mjs`

### 92 · Hochformat 9:16 und Querformat 16:9.

**Erfüllt** · [Masterplan, Z. 189](../../ZERO_MASTER_PLAN.md#L189)

Die Auswahl wechselt Breite und Höhe für Hochformat und Querformat. Der Export vergleicht seine tatsächlichen Abmessungen.

**Geltungsbereich**

Belegt sind 9:16 und 16:9.

**Code**

`lib/productionSpecification.ts` Z. 140–152, `lib/localVideoCompositor.ts` Z. 464–478

**Tests**

`tests/productionSpecification.test.ts`, `tests/localVideoCompositorRecorder.integration.test.mjs`

### 93 · Full HD als Zielqualität.

**Erfüllt** · [Masterplan, Z. 190](../../ZERO_MASTER_PLAN.md#L190)

Standardziel ist 1080 × 1920 oder 1920 × 1080. Der Export prüft das dekodierte Ergebnis.

**Geltungsbereich**

Ab 600 Sekunden wechselt das iPhone zum Speicherschutz auf 720p. Bestimmte Ausweichwege nutzen ebenfalls 720p.

**Code**

`lib/localVideoCompositor.ts` Z. 467–477, `lib/localVideoCompositor.ts` Z. 1151–1157, `lib/localVideoCompositor.ts` Z. 1626–1632

**Tests**

`tests/localVideoCompositorRecorder.integration.test.mjs`, `tests/videoRecorderProfiles.test.ts`

### 94 · H.264/AAC-kompatibler MP4-Export.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 191](../../ZERO_MASTER_PLAN.md#L191)

Alle drei Testfilme enthalten H.264-Bild und AAC-Ton mit 48 kHz. Die 720p-Kopie prüft die ursprünglichen Tonpakete einzeln. Die beiden neuen Kopien liegen als H.264 mit 720 × 1.280 Pixeln, 24 Bildern pro Sekunde und den ursprünglichen AAC-Paketen vor.

**Geltungsbereich**

Erfordert verfügbare Encoder und erfolgreiche technische Abnahme. Ein WebM zählt hier nicht als MP4.

**Code**

`lib/browserAacExport.ts` Z. 10–45, `lib/mp4Tracks.ts` Z. 295–346, `src/zero/studio/compactMp4.ts` Z. 55–83, `src/zero/studio/compactMp4.ts` Z. 112–173, `src/zero/studio/compactMp4.ts` Z. 58–172, `src/zero/studio/captionChanges.ts` Z. 6–67

**Tests**

`tests/mp4RealMedia.test.ts`, `tests/mp4Tracks.test.ts`, `tests/localVideoCompositorRecorder.integration.test.mjs`, `tests/compactMp4.test.ts`, `tests/captionChanges.test.ts`, `tests/captionReview.integration.test.mjs`

### 95 · Speicheroptimierung für das iPhone.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 192](../../ZERO_MASTER_PLAN.md#L192)

Der Browser schreibt in begrenzten Blöcken. Die optionale Kopie verwendet das fertige Original und bricht vor der Grenze von 20.000.000 Byte ab. Die verkleinerten Filme haben 12.610.555 und 12.446.619 Byte. Auch beide ZIPs mit Aufnahmen und Texten bleiben einzeln unter 20 MB.

**Offen**

Spitzenverbrauch und Absturzfreiheit unter realem iOS-Speicherdruck bleiben zu messen.

**Code**

`lib/videoChunkSink.ts` Z. 110–166, `lib/videoFramePlan.ts` Z. 101–120, `src/zero/studio/compactMp4.ts` Z. 12–55, `src/zero/studio/compactMp4.ts` Z. 101–173, `src/zero/studio/compactMp4.ts` Z. 77–172, `src/zero/memory/previewExport.ts` Z. 8–56

**Tests**

`tests/compactMp4.test.ts`, `tests/videoChunkSink.test.ts`, `tests/videoFramePlan.test.ts`, `tests/compactMp4Panel.integration.test.mjs`, `tests/previewExport.test.ts`

### 96 · Zuverlässiges Speichern und Teilen.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 193](../../ZERO_MASTER_PLAN.md#L193)

Die kompakte Kopie wird separat geprüft und erst nach einem zweiten Tipp übergeben. Abbruch und Hintergrundwechsel lassen das Original verfügbar. WebKit und Chromium öffneten beide separat gesicherten Filmpakete und konnten MP4 und einzelne WAV-Dateien lokal ausgeben. Auch nach einem erzwungenen Abspielabbruch blieben die Dateien verfügbar. Eine erneute Prüfung im selben Tab war erfolgreich.

**Offen**

Offen bleiben das echte iPhone, die letzte Übergabe an Dateien oder Fotos und die Speichergrenze auf dem Gerät.

**Code**

`src/zero/workspace/CompactMp4Panel.tsx` Z. 38–123, `components/FilmDirectorView.tsx` Z. 3241–3286, `lib/videoExport.ts` Z. 60–131, `lib/videoShareLifecycle.ts` Z. 30–87, `src/zero/workspace/CompactMp4Panel.tsx` Z. 22–124, `src/zero/workspace/CaptionReview.tsx` Z. 68–113

**Tests**

`tests/videoExport.test.ts`, `tests/videoShareLifecycle.test.ts`, `tests/videoDownloadLease.test.ts`, `tests/compactMp4Panel.integration.test.mjs`, `tests/captionReview.integration.test.mjs`

### 97 · Technische Prüfung der fertigen Ausgabedatei.

**Erfüllt** · Neuer Beleg · [Masterplan, Z. 194](../../ZERO_MASTER_PLAN.md#L194)

Das Studio prüft Spuren, Zeitachsen und drei decodierte Bilder. Bei kleinen Kopien prüft es zusätzlich Dateigröße, Bildzahl, Abmessungen und Tonpakete. Nach der Ausgabe kann ZERO Sprechzeilen und Rollenbilder prüfen und die Untertitel an Wechseln mit dem großen Original vergleichen. Die Einzelbildansicht verwirft Lücken, falsche Zeitstempel und vertauschte Bilder.

**Geltungsbereich**

Das ist eine technische Freigabe. Künstlerische Qualität wird unabhängig bewertet.

**Code**

`lib/localVideoCompositor.ts` Z. 1603–1635, `lib/mp4Timeline.ts` Z. 527–548, `lib/browserVideoDecode.ts` Z. 238–295, `src/zero/studio/compactMp4.ts` Z. 127–173, `src/zero/studio/compareCaptions.ts` Z. 40–135, `src/zero/studio/inspectDialogueMovie.ts` Z. 64–145, `src/zero/studio/dialogueFrames.ts` Z. 9–79

**Tests**

`tests/mp4Tracks.test.ts`, `tests/mp4RealMedia.test.ts`, `tests/browserVideoDecode.test.ts`, `tests/compactMp4.test.ts`, `tests/captionReview.integration.test.mjs`, `tests/dialogueInspection.test.ts`, `tests/dialogueFrames.test.ts`

### 98 · Erhaltung sämtlicher abgeschlossener Produktionsschritte.

**Teilweise** · Neuer Beleg · [Masterplan, Z. 195](../../ZERO_MASTER_PLAN.md#L195)

Die Regie kann gesicherte Aufnahmen wiederverwenden. Kopieren lässt das fertige Original bestehen. Die Plandatei bewahrt zusätzlich die Texte. Für beide Dialogfolgen wurden Film, Drehbuch und Einzelaufnahmen aus der getrennten Neon-Sicherung vollständig zurückgelesen.

**Offen**

Für jeden abgeschlossenen Teilschritt nach Geräteverlust oder gelöschtem Browserspeicher fehlt eine vollständige Wiederherstellungsgarantie.

**Code**

`lib/filmProductionPipeline.ts` Z. 313–345, `lib/videoExportCheckpoint.ts` Z. 323–355, `lib/filmProgressCheckpoint.ts` Z. 37–53, `src/zero/memory/previewExport.ts` Z. 8–56, `lib/videoExportCheckpoint.ts` Z. 323–401, `src/zero/memory/seriesRoles.ts` Z. 69–106

**Tests**

`tests/productionResumeContracts.test.ts`, `tests/episodeCheckpointAssembly.test.mjs`, `tests/videoExportCheckpoint.test.ts`, `tests/previewExport.test.ts`, `tests/seriesRoles.test.ts`
