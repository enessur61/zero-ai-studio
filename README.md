# ZERO AI STUDIO

**BEYOND LIMITS.**  

> **Verifizierungsstatus (16.11.2026):** Die Oberfläche und die Backend-Routen sind im Quellcode vorhanden, aber nicht alle Provider sind ohne Zugangsdaten nutzbar. Gemini 3.8 Flash ist ein reales Modell laut offizieller Modellliste; der kostenlose API-Tarif ist kontingentbegrenzt und benötigt einen eigenen API-Key. Ein Modellstatus „FUNKTIONIERT“ darf erst nach erfolgreichem Live-Test gesetzt werden. Pollinations verlangt inzwischen einen API-Key für Generierungsanfragen; ein kostenfreier oder unbegrenzter Betrieb darf daher nicht pauschal zugesichert werden.
Eigenständige 0 € KI-Produktionsplattform für Web & iPhone 16 Pro Max (installierbare PWA; native On-Device-KI als separate Roadmap) mit **ZERO CORE**, **Model Hub**, **Film Director**, **Image/Video/Audio/Music Studios**, **Character Engine**, **Web Intelligence**, **Automation Engine** und **Langzeitgedächtnis**.

---

## ZERO COST GUARD (gemeinsames Tagesbudget)

Alle serverseitigen Cloudflare-Workers-AI- und Gemini-Free-Tier-Aufrufe müssen vor dem Providerzugriff eine atomare Reservierung im gemeinsamen PostgreSQL-Tagesbudget erhalten. Die Reservierung wird über alle Studios und ZERO-Instanzen geteilt und zusammen mit einem Audit-Ereignis dauerhaft gespeichert. Bei fehlender Datenbank, ungültiger Konfiguration, SQL-Fehlern oder ausgeschöpftem Budget wird fail-closed gestoppt; es gibt keinen lokalen Produktions-Fallback und keinen kostenpflichtigen Provider-Fallback.

Die Kostenfreigabe ist standardmäßig deaktiviert. Nur nach manueller Prüfung des tatsächlichen Anbieter-Tarifs und der Abrechnungsoptionen darf ein Administrator alle erforderlichen Variablen ausdrücklich setzen:

```env
ZERO_COST_GUARD_ENABLED=false
ZERO_COST_GUARD_FREE_ONLY_CONFIRMED=false
ZERO_COST_GUARD_DAILY_REQUEST_LIMIT=0
ZERO_CLOUDFLARE_AI_ENABLED=false
ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED=false
```

Für Cloudflare müssen die beiden Cloudflare-Freigaben zusätzlich ausdrücklich bestätigt werden. Für Gemini bleibt `ZERO_GEMINI_FREE_TIER_ONLY` erforderlich. Das interne Budget zählt Provider-Anfragen, nicht Cloudflare-Neurons oder Provider-seitige Token-/Audio-/Bildmengen; es ersetzt deshalb weder die Kontrolle des tatsächlichen Provider-Tarifs noch das jeweilige Provider-Kontingent. Das interne Tagesbudget setzt sich UTC-basiert zurück, Provider-Quota-Sperren werden dadurch nicht automatisch aufgehoben.

Produktionsaufrufe benötigen `DATABASE_URL`. Ohne persistente PostgreSQL-Kontrolle bleibt der Guard gesperrt. Keine dieser Variablen wird automatisch aktiviert oder in einem Deployment gesetzt.

## 1. Projektstruktur

Die produktive Web-App liegt bewusst im Repository-Root; die iPhone-App und die optionalen Worker sind getrennte Pakete.

```text
/
├── App.tsx, main.tsx, index.css       # React/Vite-Einstieg und globale Styles
├── components/                       # Studio-Oberflächen
├── lib/                              # Browser-Engines, PWA- und API-Client
├── server.ts                         # Express-Einstieg und API-Routen
├── server/                           # Backend-Module, KI-Router, Persistenz, Backups
├── src/types/                        # Kanonische gemeinsame TypeScript-Typen
├── types/                            # Kompatibilitäts-Export für bestehende Imports
├── public/                           # PWA-Dateien, Icons und statische Medien
├── ios/
│   ├── ZEROAIStudio/                 # XcodeGen-Projekt für die iPhone-App
│   └── ZeroCoreML/                   # Swift-Paket und native Modelladapter
├── piper-worker/                     # Eigenständiger CPU-Piper-TTS-Worker
├── gpu-worker/                       # Optionaler CUDA/Wan-Worker (nicht vorausgesetzt)
├── searxng/                          # Optionale private Suchdienst-Konfiguration
├── tests/                            # Unit- und Integrationstests
└── docs/                             # Architektur- und Sicherheitsdokumentation
```

Laufzeitdaten und Backups werden zur Laufzeit erzeugt und gehören nicht in Git.

---

## 2. Installation & Lokaler Start

### iPhone-Installation

ZERO AI STUDIO ist als installierbare PWA vorbereitet. Öffne die veröffentlichte HTTPS-Adresse in Safari auf dem iPhone, tippe auf **Teilen → Zum Home-Bildschirm** und bestätige. Die App-Shell kann danach offline angezeigt werden; private API-Daten, Projekte, Chats und Memory werden ausdrücklich nicht im Service Worker zwischengespeichert. KI-Funktionen benötigen weiterhin eine Serververbindung.

### iPhone-first TikTok-Produktion

Das iPhone 16 Pro Max ist die vorgesehene Bedien- und Produktionszentrale: Drehbuch und Episodenplanung, Szenenfreigabe, Warteschlange, Fortschritt, Vorschau, manuelle Korrekturen und MP4-Export müssen über die PWA bzw. die native WKWebView-App bedienbar sein. Die Web-App darf für lange Produktionen nicht voraussetzen, dass Safari dauerhaft im Vordergrund bleibt; langlebige Jobs laufen serverseitig und werden nach Wiederöffnung anhand ihres persistenten Status fortgesetzt.

Die lokale Browser-Compositor-Engine rendert aus verfügbaren Bild-/Videoclips, Voiceover, optionaler Audiospur und Untertiteln ein 9:16-Master. Auf iOS müssen Codec-/MediaRecorder-Unterstützung, Audio-Mix, Speicherplatz, Hintergrundverhalten und Download/Teilen auf einem echten iPhone getestet werden. Ein erfolgreicher Desktop-Build ist kein Nachweis für iPhone-Exportfähigkeit.

Wan 2.1 T2V-1.3B läuft laut GPU-Worker-Dokumentation ausschließlich auf einer NVIDIA-CUDA-GPU; CPU- und iPhone-Ausführung werden nicht unterstützt. Das iPhone steuert daher den optionalen externen Worker über authentifizierte Backend-Aufträge, ohne GPU-Token im Browser offenzulegen. Solange kein nachweislich kostenfreier GPU-Host bereitsteht, bleiben Wan-Generierung und beide Kostensperren deaktiviert.

Die vorhandenen Swift-Adapter sind nicht automatisch produktionsbereit: Piper benötigt noch einen verlinkten ONNX-Runtime-Backend und eSpeak-kompatiblen Phonemizer; Whisper benötigt eine native whisper.cpp-Metal-Bridge und Modellgewichte. Ein iOS-Projekt/Adapter-Symbol allein gilt nicht als erfolgreiches On-Device-Modell. ZERO muss jeden Adapter erst nach erfolgreichem iPhone-Laufzeittest als verfügbar markieren.

### Cloudflare Workers AI (ZERO Chat, Bildgenerierung & Transkription)
Für ZERO CORE mit GLM-4.7-Flash, FLUX.1 Schnell und Whisper Large-v3-Turbo müssen diese Variablen serverseitig gesetzt sein:

```env
CLOUDFLARE_ACCOUNT_ID="DEINE_ACCOUNT_ID"
CLOUDFLARE_API_TOKEN="DEIN_WORKERS_AI_API_TOKEN"
```

Der Cloudflare Free-Tarif stellt eine gemeinsame Zuteilung von 10.000 Neurons pro Tag für Workers AI bereit. Das Kontingent wird von allen verwendeten Workers-AI-Modellen gemeinsam genutzt und providerseitig begrenzt. Bei 429/ausgeschöpftem Kontingent stoppt ZERO; es gibt keinen kostenpflichtigen Fallback. GLM, FLUX und Whisper müssen im Model Hub separat erfolgreich live getestet und aktiviert sein. FLUX.1 Schnell erzeugt zunächst ein quadratisches Bild; ZERO schneidet dieses bei Bedarf lokal auf das gewünschte 16:9-, 9:16- oder 4:3-Format zu.

### Voraussetzungen
- **Node.js 22 LTS** (der Server wird mit `tsx` gestartet)
- **npm**
- Optional: eigener **Google Gemini API Key** im Free Tier für zusätzliche Gemini-basierte Funktionen

### Schritt-für-Schritt

1. Abhängigkeiten installieren:
   ```bash
   npm install
   ```

2. Umgebungsvariablen anlegen (`.env.example` kopieren und API-Key eintragen):
   ```bash
   cp .env.example .env
   ```
   In `.env`:
   ```env
   GEMINI_API_KEY="DEIN_KOSTENLOSER_GEMINI_API_KEY"
   ZERO_GEMINI_FREE_TIER_ONLY=true  # Nur nachdem Google-Cloud-Abrechnung deaktiviert wurde
   APP_URL="http://localhost:3000"
   ```
   > **Wichtig für 0 €:** Die kostenlose Gemini-Stufe hat providerseitige Tageslimits. Wenn für das Google-Cloud-Projekt Abrechnung aktiviert ist, können Anfragen nach Erreichen von Freikontingenten kostenpflichtig werden. ZERO kann den Google-Abrechnungsstatus nicht auslesen. Deshalb bleiben alle Gemini-Aufrufe standardmäßig gesperrt, bis du die Abrechnung im Google-Cloud-Projekt deaktiviert und die Einstellung `ZERO_GEMINI_FREE_TIER_ONLY=true` bewusst gesetzt hast. ZERO verwendet keinen kostenpflichtigen Fallback.

3. Entwicklungsserver starten (Port 3000):
   ```bash
   npm run dev
   ```

4. Typprüfung & Produktions-Build erstellen:
   ```bash
   npm run lint
   npm run build
   npm start
   ```

---

## Cloud-GPU policy

ZERO startet keine neuen Cloud-GPU-Videogenerierungen. Die serverseitige Freigabe ist im Produktcode hart gesperrt; auch gesetzte historische Wan-Umgebungsvariablen können keine neuen Aufträge autorisieren. Film Director und Video Studio senden deshalb keine neuen Wan-Aufträge.

- Die Filmproduktion verwendet den lokalen Canvas-/MediaRecorder-Storyboard-Export.
- Fehlende oder nicht ladbare Szenenbilder und alte Videoclips fallen beim Export auf den lokalen Storyboard-Hintergrund zurück.
- Bereits im ZERO-Projektarchiv gespeicherte Videoclips bleiben für Wiedergabe und Schnitt verfügbar.
- Das optionale GPU-Worker-Paket bleibt nur aus Kompatibilitäts- und Auditgründen im Repository. Es ist kein aktiver Produktionsweg.
- Es gibt keinen kostenpflichtigen oder GPU-basierten Fallback.

## OpenCode-Integrationsstatus

ZERO enthält eine optionale OpenCode-v2-Laufzeit im Docker-Image. Bei aktiviertem `ZERO_OPENCODE_ENABLED=true` startet der Server OpenCode lokal auf Loopback; der Container-Datenträger `zero-app-data` speichert die OpenCode-Datenbank. ZERO BRAIN, Film Director und die Serien-Dramaturgie verwenden ausschließlich Modelle aus der statischen OpenCode-Free-Allowlist, wenn OpenCode für alle Preisstufen exakt 0 USD meldet. Andernfalls bleibt OpenCode gesperrt und die vorhandenen Free-Tier-Routen greifen nur bei ausdrücklicher Tarif-/Budgetfreigabe. Es gibt keinen kostenpflichtigen Fallback. Der lokale OpenCode-Server wurde in dieser Branch-Änderung noch nicht deployed oder live getestet.


---

## 3. iPhone-PWA installieren

ZERO kann als installierbare Web-App auf dem iPhone genutzt werden. Die PWA verwendet den eigenständigen Anzeige-Modus und registriert einen Service Worker für den App-Shell-Cache.

### Auf dem iPhone installieren

1. ZERO über die **HTTPS-Adresse der veröffentlichten Produktionsseite** in Safari öffnen.
2. In Safari auf **Teilen** tippen.
3. **Zum Home-Bildschirm** auswählen.
4. Den Namen „ZERO AI“ bestätigen und auf **Hinzufügen** tippen.
5. ZERO anschließend über das neue Home-Bildschirm-Symbol starten.

Der Installationshinweis erscheint auf iPhones automatisch, solange ZERO noch nicht als eigenständige Home-Bildschirm-App läuft. Die PWA benötigt eine veröffentlichte HTTPS-Adresse; localhost auf dem Entwicklungsrechner ist keine nutzbare iPhone-Produktionsadresse.

### Offline- und Datenschutzverhalten

- Der Service Worker cached die App-Shell und statische Build-Assets, damit die Oberfläche nach einem vorherigen Online-Aufruf erneut geladen werden kann.
- **API-Aufrufe werden ausdrücklich nicht gecached.** Projekte, Chats, Memory, Sitzungen und andere private Serverdaten landen dadurch nicht im Offline-Cache.
- Anmeldung, Synchronisierung, KI-Provider und serverseitige Studios benötigen weiterhin eine erreichbare ZERO-Serverinstanz und gegebenenfalls gültige Zugangsdaten.
- Ein Offline-Start kann die Oberfläche anzeigen, bedeutet aber nicht, dass serverabhängige Funktionen offline arbeiten.
- Nach einem neuen Deployment wird der Service Worker durch eine neue Shell-Version aktualisiert.

### Produktionsvoraussetzungen

Die PWA muss unter HTTPS ausgeliefert werden. Der Hoster muss den Build-Ordner dist/ inklusive manifest.webmanifest, sw.js und icons/ ausliefern und die Express-API unter derselben Origin bereitstellen oder korrekt weiterleiten. Eine iPhone-Installation und echte Safari-Funktionstests sind nach dem Deployment auf dem Gerät zu prüfen.

---

## 4. API-Schnittstellen (Express Backend)

| Methode | Endpunkt | Funktion |
| --- | --- | --- |
| `GET` | `/api/health` | Minimaler öffentlicher Health-Check (keine privaten Projekt-/Kontodaten) |
| `GET` | `/api/system/audit` | Ist-Zustand, 12-Phasen-Plan, Budget-Guard, Backups |
| `POST` | `/api/system/backup` | Erstellt manuelles Datenbank-Backup in `data/backups/` |
| `POST` | `/api/system/restore` | Stellt gespeichertes JSON-Backup wieder her |
| `GET` | `/api/system/export-zip` | Erzeugt, verifiziert (CRC32) und liefert das vollständige Projekt-ZIP |
| `GET/POST` | `/api/system/zip-backups` | Listet oder erstellt versionierte, CRC32-verifizierte ZIP-Backups in `exports/zips/` |
| `POST` | `/api/system/zip-backups/settings` | Aktiviert/Deaktiviert Auto-ZIP bei Änderungen (`autoZipOnChange`) |
| `GET` | `/api/system/zip-backups/:id/download` | Lädt eine bestimmte historische ZIP-Version herunter |
| `POST` | `/api/system/zip-backups/:id/protect` | Schützt oder entsichert ein ZIP-Backup vor dem Löschen |
| `POST` | `/api/system/zip-backups/:id/restore` | Prüft ZIP-Integrität, legt Vorab-Sicherheitsbackup an und stellt den Stand wieder her |
| `DELETE` | `/api/system/zip-backups/:id` | Löscht ausschließlich ungeschützte ZIP-Versionen |
| `GET` | `/api/models` | Listet alle Modelle inkl. Kostenklasse, Voraussetzungen, RAM, Lizenz & iOS-Kompatibilität |
| `GET` | `/api/models/coreml/llama-3.2` | Prüft CoreML Adapter-Paket für Llama 3.2 1B & 3B |
| `GET` | `/api/models/ios-runtime` | Prüft Quellcode und Modellgewichte; meldet niemals Deployment-Bereitschaft ohne native Runtime-Integration |
| `POST` | `/api/models/test-all` | Prüft alle kompatiblen Adapter im Modellkatalog gebündelt (inkl. IP-Cooldown-Schutz) |
| `POST` | `/api/models/:id/test` | Führt einen echten Live-Funktionstest für das jeweilige Modell aus |
| `POST` | `/api/models/:id/toggle` | Aktiviert/Deaktiviert freie Adapter (blockiert Paid-Modelle) |
| `POST` | `/api/brain/chat` | ZERO BRAIN Assistent (`gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`; Websuche separat über `gemini-2.5-flash-lite`) |
| `POST` | `/api/web/research` | ZERO WEB INTELLIGENCE über Gemini 2.5 Flash-Lite Free Tier + Google Search Grounding |
| `POST` | `/api/image/generate` | Text-to-Image über FLUX.1 Schnell auf Cloudflare Workers AI Free; iPhone-Zielformate werden nach lokaler Bildgenerierung zugeschnitten |
| `POST` | `/api/image/analyze` | Bildanalyse über live-getestetes Cloudflare Moondream 3.1; Gemini Free-Tier bleibt optionaler Weg, wenn Moondream nicht aktiviert ist |
| `POST` | `/api/audio/tts` | Sprachsynthese (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`, WAV) |
| `POST` | `/api/audio/transcribe` | Audio-Transkription über Cloudflare Whisper Large-v3-Turbo Free oder aktiviertes Gemini-Modell; VTT-/Segmentdaten werden für SRT verwendet |
| `POST` | `/api/music/compose` | KI-Musikparameter für den lokalen WebAudio DSP-Synthesizer |
| `POST` | `/api/film/direct` | Filmregie mit frei wählbarer Laufzeit von 20 bis maximal 1.200 Sekunden |
| `POST` | `/api/film/regenerate-scene` | Einzelne Szene inkl. neuem Bild regenerieren |
| `GET/POST/PUT/DELETE` | `/api/projects` | Projektverwaltung mit Versions-Snapshots & Asset-Speicherung (`POST /api/projects/:id/assets`) |
| `GET/POST` | `/api/characters` | Charakterprofile für visuelle & stimmliche Konsistenz |
| `GET/POST/DELETE` | `/api/memory` | Langzeitgedächtnis + `POST /api/memory/search` (Vektorsuche) |
| `GET/POST` | `/api/automation/run` | Mehrstufige Workflow-Automatisierung inkl. Freigabe-Gate |

---

## 4. Datenbank & Persistenz

- **Lokale Entwicklung**: Atomar geschriebene JSON-Persistenz unter `data/zero-studio-db.json` (temporäre Datei + `rename`).
- **CI / Pull Requests**: GitHub Actions startet für PostgreSQL-Integrationstests einen isolierten PostgreSQL-16-Dienst. Dieser ersetzt Neon ausschließlich für CI-/PR-Tests; die Produktionsdatenbank bleibt separat über `DATABASE_URL` konfiguriert.
- **Produktion**: PostgreSQL über `DATABASE_URL`. Die App speichert den vollständigen ZERO-Zustand als JSONB in `zero_app_state`; JSON-System-Backups und verifizierte ZIP-Archive liegen als `BYTEA` in `zero_backup_files`. Damit hängen Produktionsdaten und Backups nicht von einem flüchtigen Anwendungsdateisystem ab.
- **Initialisierung**: Tabellen werden beim ersten Datenbankzugriff automatisch angelegt. Ist noch kein Zustand vorhanden, wird das Standardprojekt initialisiert und in PostgreSQL gespeichert. Vorhandene Datensätze werden nicht durch die Initialisierung überschrieben.
- **Produktionsschutz**: Ohne `DATABASE_URL` verweigert ZERO in Produktion den Zugriff auf die JSON-Datei. `ZERO_ALLOW_EPHEMERAL_DB=true` ist ausschließlich für den CI-Smoke-Test vorgesehen und darf in keiner Produktionsumgebung gesetzt werden.
- **Backup-Limit**: Die Datenbank und die darin gespeicherten ZIP-Dateien teilen sich das Speicherlimit des PostgreSQL-Servers. Große Medienproduktionen sollten deshalb nicht dauerhaft als Binärdateien in der Datenbank archiviert werden; dafür wäre später ein separater Object-Storage nötig.

---

## 5. Ehrliche Dokumentation offener / externer Bestandteile

1. **Keine Geheimnisse im Export**: `.env`, `node_modules/`, `dist/` und die lokale Datenbank gehören nicht in Git oder Projekt-Archive. Für Gemini-Free-Tier-Funktionen ist ein eigener `GEMINI_API_KEY` als Server-Secret erforderlich. Zusätzlich bleibt Gemini gesperrt, solange `ZERO_GEMINI_FREE_TIER_ONLY` nicht ausdrücklich auf `true` gesetzt ist. Das darfst du erst tun, nachdem du im Google-Cloud-Projekt bestätigt hast, dass keine Abrechnung aktiviert ist; ZERO kann den externen Billing-Status nicht selbst prüfen.
2. **Anmeldung**: In Produktion sind alle privaten `/api/*`-Routen mit einem Admin-Login geschützt. `npm start` aktiviert diesen Schutz standardmäßig. Der lokale Entwicklungsserver (`npm run dev`) deaktiviert den Login nur für lokale Entwicklung und darf nicht öffentlich bereitgestellt werden.
3. **Native iOS-Modelle (noch nicht produktionsbereit)**: Das XcodeGen-Projekt `ios/ZEROAIStudio/` und der Swift-6-WKWebView-Host sind vorhanden; der Simulator-Build läuft in macOS-CI. Eine signierte Installation und ein echter iPhone-Gerätetest stehen noch aus. Für die acht CoreML/MLX/Whisper/Piper/Kokoro-Modelle fehlen weiterhin die Binärgewichte (ca. 0,07–2,6 GB) und teils die vollständigen Runtime-Backends/Tokenizer. Apple Foundation Models hat einen iOS-26+-Adapter, benötigt aber Apple Intelligence auf dem Gerät. Diese nativen Modelle bleiben bis zum echten Gerätetest auf `INSTALLATION ERFORDERLICH`.

4. **Lokales Browser-Modell (experimentell)**: ZERO BRAIN kann Llama 3.2 1B Instruct über WebLLM/WebGPU direkt im Browser laden. Der Erstdownload beträgt ungefähr 705 MB, der konfigurierte GPU-Speicherbedarf rund 879 MB. Es fallen keine API-Kosten an; der Modell-Download wird im Browser-Cache gehalten und kann vom Betriebssystem gelöscht werden. Das Modell nutzt Metas Llama 3.2 Community License (keine OSI-Open-Source-Lizenz) und ist bis zum echten iPhone-Safari-Test experimentell.
4. **0 € Budget-Schutz**: Kostenpflichtige oder nicht verifizierte Provider bleiben serverseitig gesperrt. Google Search Grounding wird bewusst über `gemini-2.5-flash-lite` ausgeführt, dessen offizieller Free-Tier Search-Grounding-Zugang begrenzt ist; ZERO setzt zusätzlich ein eigenes Tageslimit von 100. Der Suchaufruf wird nicht an Gemini 3.8 Flash angehängt, da dessen Free Tier Google Search Grounding nicht anbietet.
5. **iOS-Adapterstatus**: Die Swift-Dateien enthalten teilweise Protokolle und Adapter-Gerüste, aber noch nicht alle echten Runtime-Backends/Tokenizer und kein vollständiges natives iOS-App-Target. Sie werden deshalb nicht als einsatzbereit oder „Ready for Deployment“ ausgegeben.


## 8. Produktionsschutz und Anmeldung

In Produktion sind alle privaten `/api/*`-Routen (Projekte, Chats, Memory, Backups, Modellverwaltung und Studios) standardmäßig durch eine Anmeldung geschützt. Nur `/api/health` sowie die Auth-Status- und Login-Routen bleiben öffentlich erreichbar.

Vor dem Start in einer Hosting-Umgebung müssen diese vier Variablen als **Server-Secrets** gesetzt werden:

- `GEMINI_API_KEY`: eigener Google Gemini API-Key für die kostenlosen, kontingentbegrenzten Gemini-Funktionen
- `ZERO_GEMINI_FREE_TIER_ONLY`: erst nach eigener Prüfung, dass Google-Cloud-Abrechnung deaktiviert ist, exakt `true` setzen; sonst bleiben Gemini-Aufrufe gesperrt
- `ZERO_ADMIN_PASSWORD`: eigenes starkes Passwort mit mindestens 12 Zeichen
- `ZERO_SESSION_SECRET`: zufälliger, geheimer Wert mit mindestens 32 Zeichen

Alle vier Werte ausschließlich im Secret-/Environment-Bereich des Hosters hinterlegen, niemals in Git committen oder im Frontend eintragen. `ZERO_GEMINI_FREE_TIER_ONLY=true` ist eine bewusste Nutzerbestätigung, kein automatischer Billing-Nachweis. Google weist darauf hin, dass Inhalte im kostenlosen API-Tarif zur Verbesserung seiner Produkte verwendet werden können. Keine vertraulichen oder besonders sensiblen Inhalte an diesen Free-Tier senden. Ohne korrekt gesetztes `ZERO_ADMIN_PASSWORD` und `ZERO_SESSION_SECRET` verweigert der Produktionsserver den Zugriff auf private APIs. Solange `ZERO_GEMINI_FREE_TIER_ONLY` nicht `true` ist, bleiben zusätzlich alle Gemini-Aufrufe gesperrt. Die Anmeldung verwendet ein HttpOnly-, SameSite-Strict-Session-Cookie mit 12 Stunden Laufzeit und begrenzt fehlgeschlagene Login-Versuche.

Für lokale Entwicklung (`NODE_ENV` nicht `production`) bleibt die Anmeldung deaktiviert. `.env.example` enthält leere Secret-Platzhalter und die sichere Gemini-Standardsperre (`ZERO_GEMINI_FREE_TIER_ONLY=false`).


`npm start` erzwingt `NODE_ENV=production` und damit den Login-Schutz. Für die tägliche Nutzung muss der Hoster `GEMINI_API_KEY`, `ZERO_GEMINI_FREE_TIER_ONLY`, `ZERO_ADMIN_PASSWORD` und `ZERO_SESSION_SECRET` bereitstellen. Für lokale Entwicklung ausschließlich `npm run dev` verwenden; dieser Befehl startet den ausdrücklich als Development markierten Server.


## OpenCode v2 in ZERO BRAIN

ZERO BRAIN enthält einen abgesicherten OpenCode-Server-Adapter. Der Adapter akzeptiert ausschließlich die statische Allowlist der OpenCode-Free-Chatmodelle und prüft vor jeder Anfrage alle gemeldeten Preisstufen (Input, Output, Cache-Lesen und Cache-Schreiben) auf exakt 0 USD. Die OpenCode-v2-Textantwort enthält selbst kein Kostenfeld; ZERO behauptet daher keine nachgelagerte Einzelkostenmessung. Bei fehlender Verbindung, Authentifizierung oder Free-Preis-Metadaten wird kein anderer und kein kostenpflichtiger Fallback gestartet.

Für die Aktivierung muss ein eigener OpenCode-v2-Server mit HTTPS und HTTP-Basic-Auth bereitstehen. In der ZERO-Serverumgebung müssen `ZERO_OPENCODE_ENABLED=true`, `ZERO_OPENCODE_SERVER_URL` und `ZERO_OPENCODE_SERVER_PASSWORD` gesetzt werden. Der OpenCode-Server muss mit dem Free-Modell verbunden sein. Die OpenCode-Free-Angebote können zeitlich begrenzt sein und Quoten besitzen; ZERO behandelt sie daher nicht als dauerhaft garantiert.


### OpenCode-Server im Docker-Deployment

Das Produktions-Docker-Image enthält OpenCode CLI v2.4.2. Wenn `ZERO_OPENCODE_ENABLED=true` und ein mindestens 16 Zeichen langes `ZERO_OPENCODE_SERVER_PASSWORD` gesetzt sind, startet ZERO den OpenCode-Server automatisch als lokalen Prozess auf `127.0.0.1:4096`. Der Server wird nicht öffentlich freigegeben; alle Aufrufe laufen durch die authentifizierte ZERO-API. Ein externer HTTPS-OpenCode-Server kann stattdessen über `ZERO_OPENCODE_SERVER_URL` verwendet werden.

Für `docker-compose.workers.yml` ist OpenCode optional: Setze `ZERO_OPENCODE_ENABLED=true` und `ZERO_OPENCODE_SERVER_PASSWORD` beim Compose-Aufruf, um es zu starten. Die OpenCode-Daten liegen unter `/app/data`. Auf Hosting-Plattformen ohne persistentes Dateisystem können OpenCode-Anmeldedaten bei einem Container-Neustart verloren gehen; eine dauerhaft persistente OpenCode-Datenablage ist deshalb vor einer Produktionsfreigabe zu prüfen. OpenCode führt selbst keine Video-Inferenz aus und benötigt keine Cloud-GPU.


OpenCode v2 uses `OPENCODE_PASSWORD` for HTTP Basic Auth; the username is fixed to `opencode`. ZERO sets this internally for the loopback server and keeps the listener private. The official v2 CLI is installed from the pinned `@opencode/cli@2.4.2` package. Free models remain enabled in the local server; ZERO requests only models from the static Free allowlist after checking every reported price tier.


ZERO BRAIN and Film Director can use the current OpenCode Free catalog, not just MiMo: MiMo-V2.6-Flash, DeepSeek V4.1 Flash, Nemotron 3.5, Big Pickle, Tidepool, Seaglass, Iceman, Beam, Flint 40B and Hy4 Flash are in the static security allowlist. A model is offered in the UI only when the running OpenCode server reports every input, output and cache price tier as exactly zero. The catalog is time-limited and may change; unknown models remain blocked.
