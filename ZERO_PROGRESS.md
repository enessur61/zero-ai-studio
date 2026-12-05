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

## Adaptive Smart Max · 5. Dezember 2026

Basis blieb der verifizierte Remote-HEAD `3a62fcf`. Die drei Pakete verwenden die vorhandenen Projekt- und Medien-Checkpoints.

- **Modellauswahl.** AUTO darf bei einem eindeutig vor der lokalen Inferenz erkannten Ausfall auf den bereits bestätigten eigenen Piper-Worker mit demselben Thorsten-CC0-Modell wechseln. Der Wechsel gilt für den laufenden Durchlauf. Vorhandene Aufnahmen bleiben erhalten. Abbruch, unklare Fehler, laufende Serveraufträge und explizit gewählte Stimmen lösen keinen Wechsel aus. Code in `devicePiper*`, `intelligentModelRouter.ts` und `FilmDirectorView.tsx`.
- **Animation.** Neue audiogesteuerte LTX-Einstellungen erhalten eine Mimik-Anweisung aus der Dialogemotion, ohne die Dialogzeile in den Bewegungsprompt zu kopieren. Der Director prüft ältere Signaturen mit Modell, Prompt, Dauer und Referenzbytes weiter auf exakte Archivtreffer. Die freigegebenen Referenzen, Single-Speaker-Prüfung und das 10-s-Limit bleiben maßgeblich. Code in `clipQuality.ts`, `narratorDirection.ts` und `FilmDirectorView.tsx`.
- **Sprachregie und Sounddesign.** Die vorhandene Gemini-Regie steuert jetzt auch Trauer und Freude bei Erzählertexten außerhalb des Thriller-Profils. Der Mix senkt Umgebungsgeräusche und Effekte während dekodierter Sprachabschnitte zeitlich begrenzt ab. Bewusste Stille und danach gesetzte Effektzeiten bleiben getrennt. Code in `narratorDirection.ts`, `sceneSound.ts`, `videoAudioEnvelope.ts` und `localVideoCompositor.ts`.

Lokal bestanden `intelligentModelRouter`, `productionSpecification`, `directorModelRouter`, `sceneSound`, `videoAudioEnvelope`, `voiceCheckpoint`, `filmProductionOfflineE2E`, `clipQuality`, `sceneClipContinuity` sowie die Recorder-Integration mit JSDOM/FakeMediaRecorder. TypeScript, Vite-Produktionsbuild und `git diff --check` bestanden. Keine echten Provider-Aufrufe, keine neuen Filme, kein Push und kein Deployment. Praktische Stimm-, Mimik-, Lippensynchronitäts- und iPhone-Abnahme sowie vollständige automatische Modellauswahl in allen Studios bleiben offen.

## V13 · Auftragswiederaufnahme

Remote-Kandidat erneut bei `3a62fcf` bestätigt. Film Director sichert pro Projekt und Szene die signierte Absicht vor dem LTX-POST, anschließend die bestätigte Auftrags-ID und, wenn ohne signierte Query verfügbar, den Ergebnis-Pfad. Er prüft das Archiv und liest bekannte Aufträge per GET weiter. Unklare POST-Ergebnisse und veränderte Szeneneingaben blockieren Ersatzaufträge. Browser mit Web Locks koordinieren denselben Auftrag tabübergreifend, ältere Browser innerhalb des Tabs. Ein generierter Clip wird erst nach bestätigter Archivierung aus dem Journal entfernt. Eine ausdrückliche Ablehnung vor Produktionsbeginn oder ein eindeutiges Kontingent-/Warteschlangen-Ende gibt den Eintrag für einen späteren bewussten Versuch frei. Das Task Center findet das zuletzt gespeicherte Projekt auch nach einem Tab-Neustart, sofern der Server es dem angemeldeten Nutzer liefert.

Ausgeführt und bestanden: `zeroGpuVideo`, `zeroGpuContracts`, `fullSceneClips`, `directorModelRouter`, `studioSession`, `filmProductionOfflineE2E`, `voiceCheckpoint`, TypeScript und Vite-Build. Provider- und Unterbrechungstests nutzten simulierte Antworten. Keine neuen Filme, externen KI-Aufträge, CI-Läufe, Migrationen oder Deployments. Die Wiederabrufbarkeit alter Gradio-Ergebnisse auf einem echten iPhone ist offen. Der Schutz setzt erhaltenen Browserspeicher voraus und gilt für signierte Film-Director-Aufträge.

## Nächster Arbeitsblock

- Vor Änderungen `git status --short --branch` prüfen und den lokalen Kandidaten mit dem aktuellen Remote-HEAD vergleichen. Neue Remote-Entwicklungen in einer isolierten Arbeitskopie übernehmen. Produktivbereitstellung getrennt freigeben lassen.
- Den vorhandenen Produktionspfad mit vorhandenen freigegebenen Archivmedien auf iPhone/Safari abnehmen. Fokus auf vollständige Rollenstimmen, zeitlich sauberen Mix, Lippenbewegung und MP4-Download. Erst danach weitere automatische Alternativen ausrollen.
- Das Modellrouting in Bild-, Audio- und weiteren Studios schrittweise an getestete Fähigkeiten, Lizenz, autorisierte Quelle und kostenlose Laufzeit koppeln. Für Browser-Ladevorgänge tatsächliche Cache-/Byte-Fortsetzung pro Runtime verifizieren.
- Alte Arbeitskopien `/workspace/zero-issue71` und `/workspace/zero-candidate` wurden erhalten. Deren Medien- und Quota-Korrekturen sind in aktualisierter Form übernommen. Dortige uncommittete Signatur-V2-Entwürfe sind noch nicht integriert; die aktuell aktive Signatur bleibt mit bestehenden Archiven kompatibel. Die weiterentwickelten Prompt- und Routing-Module des Remote-Kandidaten sind die Grundlage für weitere Änderungen.

## ZERO INFINITY V15 · Architekturstart (5. Dezember 2026)

Remote-Ausgangsstand verifiziert: `671ea7747fb2811d38cf19ed5b344020698f934b`. V13-Anforderungen bleiben erhalten; V15 konsolidiert die Zielarchitektur in sechs Kernsysteme. Masterplan und AGENTS.md sind aktualisiert. Der alte Abschnitt zu lokalen Codex-Tests bleibt historische Selbstauskunft; keine Wiederholung oder erneute Bestätigung dieser Tests in diesem Arbeitsblock.

Erste Compiler-Grundlage: `lib/productionGraph.ts` erzeugt einen deterministischen, abhängigkeitsgeordneten Szenengraphen und ermittelt potenziell betroffene Knoten. Die bestehende `filmProductionPipeline.ts` kompiliert vor fehlender Sprach-/Clip-Erzeugung und nach Timing-Planung. Ungültige IDs, Dauer > 1200 s und vollständiger LTX-Modus > 120 Szenen bzw. > 10 s pro Szene werden abgelehnt. Keine Änderungen an Produktionssignaturen, Providerfreigaben, Archivdaten oder Modellen. Graph-Impact ist eine konservative Analyse, keine automatische Medieninvalidierung. Der Entwurf ist kein dynamischer Scheduler.

Verifikation: sechs Regressionstests in `tests/productionGraph.test.ts` ergänzt und im Testskript registriert. Noch nicht ausgeführt; vollständiger TypeScript-/Produktionsbuild und echte Safari-Abnahme stehen aus. Keine Provider-Aufrufe, keine Deployments oder Migrationen.

Nächster WEITER-Block: gezielte Graph-/Film-Pipeline-Tests und Build, gegebenenfalls Fehler beheben; konkrete Lücke im Modellrouting und praktischer Filmproduktion beheben. Graph-Impact zunächst mit bestehendem Editor read-only verbinden, erst bei nachgewiesenen Signaturtreffern über die existierenden Archivpfade wiederverwenden. Vor optionalen Architekturarbeiten tatsächliche Produktionsblocker priorisieren. Nicht erneut einen Masterplan erstellen.

## V15 · Direkte GitHub-Weiterentwicklung (5. Dezember 2026)

Ausgangscommit 72c3972b4eaffb80cb0a85511dc4b90fcec8dfcb. Nutzer genehmigte direkte Commits ausschließlich auf dem Kandidatenbranch. Preview-Autodeploy war deaktiviert.

- 7c5f9b4: Produktionsgraph und LTX-Dauer nach Serverspeicherung erneut prüfen, bevor weitere Clips angefordert werden. Abbruch vor Wan-Auftrag und im Fehlerpfad unmittelbar weitergeben; vorhandenes finally bleibt für URL-Cleanup zuständig.
- ffcb7cc: unbekannte Produktionsmodi und ungültige Szeneneinträge kontrolliert ablehnen.
- a0b0d3f: Regression für ungültige Laufzeiteingaben ergänzt.

Keine lokale Testausführung, kein Build und keine physische Safari-Abnahme in diesem Block. Keine neuen Provider-Aufträge, Deployments oder Migrationen. Nächster Block: Compiler-/Pipeline-Regressionen ausführen, anschließend studioübergreifendes Modellrouting und read-only Editor-Impact integrieren. Keine automatische Medieninvalidierung.

## V15 · Projektchat-Ausführung, Audio AUTO und Smart Editor (5. Dezember 2026)

Ausgangs-HEAD 8e5ee5418a61b32bd101f5e9ac680f4f8c6c5c9a. Direkte Commits für diesen Kandidatenbranch ausdrücklich autorisiert; die drei vorhandenen Render-Dienste melden autoDeploy=no und keinen Kandidatenbranch als konfigurierten Branch.

- INTELLIGENCE/CORE/STUDIO: 252988d und 839461f integrieren die bereits im Film Director verwendete Routing- und Ausfallregel in das Audio-Studio. AUTO bevorzugt den geladenen eigenen Piper-Worker, sonst die lokale Thorsten-Stimme; nur ein typisierter lokaler Vorbereitungsfehler und ein bestätigter Workerstatus erlauben den Wechsel auf dieselbe Stimme. Keine erneute Anfrage bei unklarem Inferenzfehler, Abort oder Workerfehler. Explizite Modellwahl bleibt getrennt; die Oberfläche benennt den AUTO-Pfad und erfolgreichen Wechsel.
- COMPILER/MEMORY/STUDIO: 8afe6e5 und 0cb303d verbinden den bestehenden Produktionsgraphen read-only mit der Vorschau manueller dramaturgischer Szenenkorrekturen. Erzähltext/Dialog zeigen potenziell betroffene Aufnahme, globales Timing, visuelle Szenen, Mix und Export; Untertitel konservativ betroffene visuelle Kette und Export. Keine neuen Provider-Aufträge, keine Medienlöschung, keine Änderung der Signaturen oder der bisherigen Korrekturfreigaben. Leere/ungültige Szenenpläne und unbekannte Szenen werden kontrolliert behandelt.
- EVOLUTION: c6a92fe und a1fc3a5 ergänzen Regressionen. 56e960e aktualisiert AGENTS.md für normale Projektchats ohne Work-/Codex-Voraussetzung, weiterhin explizite Remote-Schreibfreigabe.
- Verifikation: Die drei isolierten TS-Quelldateien productionGraph.ts, intelligentModelRouter.ts, devicePiperContract.ts und beide Testdateien wurden aus den GitHub-Inhalten lokal kopiert; alle fünf Git-Blob-SHAs stimmen exakt überein. Node 22.16.0 mit --experimental-strip-types --test: 14/14 Tests bestanden. Isolierter TypeScript 5.8.3 Strict-Check der drei Quelldateien bestanden. Kein vollständiger Checkout (DNS-Zugriff auf GitHub im lokalen Container fehlgeschlagen), daher kein vollständiges npm ci:verify, kein React-Integrationstest und kein Vite-Build. Keine echte Stimmen-/Videoerzeugung, keine Safari-Abnahme oder Deployment.
- Nächste Priorität: vorhandene Bild-/Video-/Musik-AUTO-Pfade auf gemeinsame belegte Capability-Gates prüfen und konkrete Lücken integrieren; danach exakte Archivsignaturen im inkrementellen Bearbeitungspfad sowie vollständige Rollen-/LTX-/MP4-Abnahme mit vorhandenen Medien. Keine automatische Medieninvalidierung oder Qualitätsgarantie.

## V15 · Complete Architectural Transformation – erster integrierter Block (5. Dezember 2026)

Ausgangs-HEAD 52d890b0049b939337cd2499f9b6f5ff4f5fb8c9. Direkte Commits für den bestehenden Kandidatenbranch autorisiert. Die drei Render-Dienste wurden vor Änderungen abgefragt: autoDeploy=no, keiner auf dem Kandidatenbranch. Keine neue Infrastruktur, keine Daten-/API-Migration, kein Deployment oder manueller Workflow-Start.

- KERNEL: src/zero/kernel/taskRegistry.ts zentralisiert echte Statusereignisse von Film Director, Model Hub und Brain. App.tsx nutzt einen gemeinsamen Reducer statt dreier separater Task-Stores. Recovery-Beobachtungen überschreiben keine laufende Modellaufgabe; bestehende Abbruch-Callbacks, Checkpoint-Pfade, Auth-Reset und Ausführungsverantwortung der Studios bleiben erhalten. Noch kein dauerhafter Scheduler und keine vollständige Task-Abdeckung für andere Studios.
- INTELLIGENCE/WORKSPACE: src/zero/intelligence/goalRouter.ts und der erweiterte CreateView liefern eine lokale, kostenlose Zieleingabe mit fünf bestehenden Zielstudios (Film/Serie, Bild, Audio, Musik, Brain/Coding) und expliziter Zielkorrektur. App.tsx übergibt den Text über src/zero/workspace/useGoalHandoff.ts als einmaligen Entwurf an die adressierte View. Beschäftigte Studios lehnen den Transfer ab; veraltete Navigationsgenerationen und Session-Resets sperren alte Übergaben. Die Eingabe bleibt nach Navigation gemountet, auch bei nicht verfügbarem Session Storage. Kein Providerstart durch die Übergabe, keine Änderung gespeicherter Projekte/Medien; der aktuelle Zieleingabeentwurf wird bewusst ersetzt.
- WORKSPACE: src/zero/workspace/TaskCenter.tsx integriert die Kernel-Projektion in den bestehenden App-Shell. index.css führt gemeinsam genutzte Oberflächen-, Fokus- und Touch-Tokens ein (44 px Touch-Ziel, 16 px Eingabeschrift). CreateView und TaskCenter nutzen die Tokens. Kein kompletter UI-Redesign- oder Mobilgeräte-Nachweis.
- Architektur: ZERO_MASTER_PLAN.md §18 und AGENTS.md schreiben acht Systemmodule, gerichtete Abhängigkeiten, Composition Roots, bestehende Sicherheits-/Kostenautorität, die zehn Architekturprinzipien und schrittweise Migration verbindlich fest. Nur Module mit echter Integration angelegt; keine pauschalen Dateiumzüge oder Leerstrukturen.

Verifikation: goalRouter.ts, taskRegistry.ts, studioSession.ts und tests/zeroArchitecture.test.ts lokal aus GitHub-Text rekonstruiert und alle vier Git-Blob-SHAs exakt abgeglichen. Node 22.16.0 --experimental-strip-types --test: 4/4 Tests bestanden (Zielrouting, Eingabegrenzen, Task-Isolation, Recovery/Fortschritt). Isolierter TypeScript 5.8.3 Strict-Check der drei Quelldateien ohne Fehler. Tests in package.json registriert; zusätzlicher realer React/JSDOM-Handoff-Lifecycle-Test implementiert und registriert, noch nicht ausgeführt. Vollständiger Git-Checkout weiterhin durch DNS-Fehler blockiert; React/JSDOM fehlen lokal, daher kein gesamter TypeScript-/Vite-Build, keine UI-Integration oder physische iPhone-Abnahme. Kein Provider-Aufruf und kein Testfilm. Historische Testergebnisse aus früheren Blöcken nicht erneut ausgeführt.

Nächster Block: sichere Task-Eigentümerschaft und isolierte Fehlergrenzen für weitere Studios, danach gemeinsame Capability-Verträge an vorhandenen Bild-/Audio-/Film-Adaptern integrieren. Tatsächliche Filmproduktionsblocker und exakte Archivsignaturen bleiben vorrangig; vollständigen React-/Produktionsbuild bei verfügbarer Umgebung ausführen.

## V15 · Capability-basierte Runtime und sichere Produktionsvorbereitung (5. Dezember 2026)

Ausgangs-HEAD b3acbcbfc5561c7a2db50855a8e4b49f515acab9. Direkte Commits für den Kandidatenbranch ausdrücklich autorisiert; drei bestehende Render-Dienste mit autoDeploy=no, keiner auf diesem Branch. Keine neue Infrastruktur, keine Daten-/API-Migration, kein Deployment oder manueller Workflow-Start.

- CORE/INTELLIGENCE: src/zero/core/modelEligibility.ts vereinheitlicht die bestehenden Modell- und Quota-Nachweise für chooseZeroChatModel und chooseZeroMediaModel. Explizite boolesche Freigaben, 0-Kosten, reale Adaptertests, aktuelles UTC-Kontingent und getrennte lokale Runtime-Evidenz. Cloud-Adapter mit nicht bestätigtem Status sowie ausdrücklich gesperrte/inkompatible lokale Modelle bleiben ausgeschlossen. Fehlende optionale freeTierType-Metadaten bleiben aus Kompatibilitätsgründen zulässig; dies ist keine neue Lizenzprüfung oder Live-Provider-Zertifizierung.
- STUDIO/CORE: server/filmProviderReadiness.ts und server.ts prüfen vor der Modellwahl in Chat, Bild, Film-Szenenbild, TTS und Transkription die vorhandene Provider-Konfiguration. Aufgaben-Allowlist und serverseitige Kosten-/Quota-Reservierungen bleiben autoritativ. Explizite Gemini-TTS-Modellwahl wird nicht mehr stillschweigend ersetzt (einschließlich Regie-Modell). Keine neuen Provider oder kostenpflichtigen Fallbacks.
- KERNEL/WORKSPACE: KernelSessionEpoch und reportOwnedTask sperren alte Task-Callbacks nach Logout/Session-Expiry. App.tsx verwirft nach Session-Wechsel verspätete loadAllData-Ergebnisse; recover-film überschreibt weder laufende Filmaufgaben noch fertige MP4-Anzeigen. Bestehende Projekt- und Medien-Checkpoints bleiben unverändert. Kein neuer dauerhafter Scheduler; weitere Studio-Auftragsquellen und isolierte View-Fehlergrenzen bleiben offen.
- COMPILER/STUDIO: src/zero/compiler/lipSyncPlan.ts wird vor der neuen Clip-Erzeugung im Film Director ausgeführt. Bei ausdrücklich verlangter Lippenanimation werden sämtliche Dialogszenen auf bekannte Einzelfigur-, Sprachaufnahme- und Freigabe-Voraussetzungen geprüft, damit ein erkennbarer Fehler einer späteren Szene keine unnötigen vorangehenden GPU-Aufträge auslöst. Optionale Lip-Sync-Pfade bleiben unverändert; echte Referenzbytes, Provider-Vertrag und Archivsignatur werden weiterhin im bestehenden Clip-Pfad geprüft. Kein Nachweis tatsächlicher Lippensynchronität.

Verifikation: tests/zeroCapabilityKernel.test.ts registriert und in finaler Fassung unter Node 22.16.0 mit --experimental-strip-types --test tatsächlich ausgeführt: 8/8 bestanden. Alle neun dafür lokal rekonstruierten GitHub-Dateien (modelEligibility, taskRegistry, filmProviderReadiness, cloudflareBudgetGate, lipSyncPlan, zeroRouter, intelligentModelRouter, devicePiperContract, Tests) per git hash-object exakt gegen die Blob-SHAs abgeglichen. Der Test umfasst echte Routing-Funktionen mit synthetischen Modell-/Quota-Daten, Task-Epoch, Recovery und Lip-Sync-Preflight; keine HTTP-/React-/Provider-Integration oder Live-Medienproduktion. Vollständiger Git-Checkout erneut wegen DNS-Fehler blockiert; kein npm ci:verify, keine vollständige TypeScript-Prüfung, kein Vite-Build, keine iPhone-Abnahme. Keine früheren Tests als erneut ausgeführt gemeldet.

Nächster Block: Task-Eigentümer für weitere Studio-Aufträge und isolierte Fehlergrenzen mit React-Lifecycle-Prüfung; Capability-Verträge für LTX/Piper und inkrementelle Archivwiederverwendung ausbauen. Filmproduktionsblocker und reale MP4-Abnahme bleiben vorrangig. Neue Provider erst nach nachgewiesenen kostenlosen Bedingungen und bestehender Autorisierung.
