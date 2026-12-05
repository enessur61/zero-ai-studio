# ZERO AI STUDIO · Entwicklungsstand

Stand 5. Dezember 2026. Lokaler Release-Kandidat `fix/zero-production-checkpoint` in `/workspace/zero-next`. Basis ist der einmalig verifizierte Remote-HEAD `3a62fcfc178c225e93902da52b848344749b34f0` von `candidate/zero-unified-2026-12-02`. Die zuletzt vom Nutzer bestätigte Live-Revision ist `0d8ce4916ad215e1bda5cefa716d75e1e2e99d0e`.

## Erledigt

- `e7f8aa6` übernimmt die lokale Medienkorrektur. Standard 80 s, vollständiger Film bis 1.200 s, LTX bis 10 s pro Abschnitt, 120 Archivclips innerhalb von 500 MiB. MP4/WebM für Szenen und Inline-Importe werden mit vorhandenem FFprobe geprüft. Quellmaterial hat eine eigene Laufzeit. Der optionale Server-CPU-Export bleibt aus Ressourcengründen bei 120 s und 32 MiB.
- `82eaf06` führt Gemini-Einzel-, Sammel- und Registry-Modelltests über die zentrale Quota-Reservierung. Der Test eines Modells stoppt bei abgelehnter Reservierung vor dem SDK und nutzt den dauerhaften Lock bei bestätigter Tageserschöpfung. Lokale Schutzlimits sind keine Provider-Garantie.
- `2169a4c` prüft signierte Archivclips vor neuen LTX-Aufträgen. Der Film Director kann optionales LTX Audio bei eindeutig inkompatiblen öffentlichen Laufzeit- oder Vertragsmetadaten durch LTX 2.3 mit der bereits gespeicherten separaten Dialogspur ersetzen. Dieser Pfad sendet keine WAV und nutzt weiterhin die bestehende ZeroGPU-Prüfung. Bei ausdrücklich gewünschter Lippensynchronisation, unklarem Status, HTTP 429 oder nach Auftragsbeginn gibt es keinen automatischen Wechsel. Bereits archiviertes Material nutzt weiter die exakten Modell-, Prompt-, Referenz- und Timing-Signaturen.
- Der Remote-Kandidat enthält bereits versionierte Prompt-Spezifikation, 15 Stilprofile, Serienkontinuität, projektbezogene Formulardaten, einzelne Sprach-Checkpoints und persistente Statusmeldungen für unterbrochene Modell-Ladevorgänge. Diese Pfade wurden beibehalten.

## Lokale Verifikation

- `npm run lint`, `npm run build` und `git diff --check` bestanden. Vite meldete große Bundles.
- Ausgeführt mit `node --import tsx tests/<Name>.test.ts`: `directorModelRouter`, `zeroGpuContracts`, `zeroGpuVideo`, `fullSceneClips`, `filmProductionPipeline`, `filmProductionOfflineE2E`, `quotaGuardHardening`, `projectVideoStore`, `filmLimits`, `extendedLtxTimeline`, `productionSpecification`, `mp4Timeline`, `projectVideoDuration`, `projectVideoHttp`, `voiceCheckpoint`, `directorProjectForm`, `webgpuPendingModels`. Provider wurden gemockt. Die FFmpeg-Tests prüften lokale Format-Fixtures. Die 80-s-Pipeline und die 1.200-s-Grenze wurden mit Testdaten geprüft.
- Kein weiterer Testfilm, kein neuer Provider-Auftrag und kein physischer Safari-/iPhone-Abnahmelauf in diesem Block. Keine Aussage über erreichte filmische Qualität, Lippensynchronität oder native 1080p-Generierung. Kein Push, Merge, CI-Lauf, Deployment oder Datenbankmigration. PR #123 wurde nicht verändert.

## Produktionsarten und Abnahme

`tests/directorModelRouter.test.ts` prüft Erkennung und Prompt-Routing für alle 15 Profile in `lib/filmStyleIntent.ts`. Die jeweilige Adapterfähigkeit wird vor einer späteren Ausführung über bestehende Verträge geprüft. Live-Verfügbarkeit, kostenlose Restkontingente, erfolgreiche Produktion und MP4-Geräteabnahme wurden in diesem Block für keines der Profile bestätigt.

| Profile | Verifizierter Integrationsumfang | Offene praktische Abnahme |
| --- | --- | --- |
| Realfilm, fotorealistisches CGI, Anime, Cartoon, Experimentalfilm | Stilvorgabe für LTX, Interface und Routing lokal getestet | Bewegung, Stiltreue, Stimmen und Export mit bestehendem Material |
| 3D/CGI, 2D/3D-Hybrid, Realfilm-Animationshybrid | Visuelle Stilvorgabe und bewusste Stilwechsel | Editierbare Assets, Rigging und tatsächliches Compositing |
| Stop-Motion, Claymation, Puppentrick | Stilisierter KI-Prompt | Physische Aufnahmen und Bewegungsqualität |
| Rotoskopie, Motion Capture, Machinima | Visuelle Stilvorgabe | Echtes Ausgangsmaterial samt Tracking oder Engine-Workflow |
| Dokumentarfilm | Stilvorgabe und Anweisung, synthetische Rekonstruktionen zu kennzeichnen | Nachweisbare Recherche, Quellenprüfung und dokumentarischer Schnitt |

## Nächster Arbeitsblock

- Vor Änderungen `git status --short --branch` prüfen und den lokalen Kandidaten mit dem aktuellen Remote-HEAD vergleichen. Neue Remote-Entwicklungen in einer isolierten Arbeitskopie übernehmen. Produktivbereitstellung getrennt freigeben lassen.
- Den vorhandenen Produktionspfad mit vorhandenen freigegebenen Archivmedien auf iPhone/Safari abnehmen. Fokus auf vollständige Rollenstimmen, zeitlich sauberen Mix, Lippenbewegung und MP4-Download. Erst danach weitere automatische Alternativen ausrollen.
- Das Modellrouting in Bild-, Audio- und weiteren Studios schrittweise an getestete Fähigkeiten, Lizenz, autorisierte Quelle und kostenlose Laufzeit koppeln. Für Browser-Ladevorgänge tatsächliche Cache-/Byte-Fortsetzung pro Runtime verifizieren.
- Alte Arbeitskopien `/workspace/zero-issue71` und `/workspace/zero-candidate` wurden erhalten. Deren Medien- und Quota-Korrekturen sind in aktualisierter Form übernommen. Dortige uncommittete Signatur-V2-Entwürfe sind noch nicht integriert; die aktuell aktive Signatur bleibt mit bestehenden Archiven kompatibel. Die weiterentwickelten Prompt- und Routing-Module des Remote-Kandidaten sind die Grundlage für weitere Änderungen.
