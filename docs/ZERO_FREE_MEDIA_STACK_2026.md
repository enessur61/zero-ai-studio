# ZERO AI STUDIO — kostenloser High-End-Medienstack

**Recherche-Stand: 29. November 2026**  
**Ziel:** bestmögliche Medienproduktion ohne kostenpflichtige APIs, bezahlte Fallbacks oder gemietete Cloud-GPUs.

Dieses Dokument trennt vier Dinge, die nicht verwechselt werden dürfen: offene Modellgewichte, kostenlose Softwarelizenzen, kostenlose Rechenleistung und eine tatsächlich in ZERO getestete Integration. Ein Modell kann kostenlos herunterladbar sein und trotzdem eine teure GPU benötigen. Ein Repository kann MIT/Apache-lizenziert sein, während einzelne Modellgewichte andere Nutzungsbedingungen haben.

## Architekturentscheidung

OpenCode ist als Agenten- und Produktions-Orchestrator vorgesehen — nicht als Video-Diffusionsmodell. **Die derzeitige ZERO-Bridge nutzt OpenCodes stateless Generate-Text-API. Sie startet noch keine OpenCode-Agentensitzungen und führt über die Web-App keine Shell-/FFmpeg-/Manim-Aufträge aus.** Ein späterer Produktions-Agent muss in einer isolierten Laufzeit mit einer festen Befehls-Allowlist, Arbeitsverzeichnis-Sandbox, Zeit-/Speicherlimits und ZERO-Kosten-Gates betrieben werden. Keine beliebigen Shell-Befehle, keine bezahlten Provider und keine automatische Umgehung von Quoten.

Die Produktionspipeline soll in austauschbare Adapter aufgeteilt werden:

1. **Director / OpenCode:** Drehbuch, Szenenzerlegung, Shot-Listen, Prompts, Kontinuität, Renderplan.
2. **Visual Engines:** lokal programmierte Canvas-/SVG-/HTML-Animationen; später echte Bild-/Videodiffusion, sofern passende kostenlose Hardware vorhanden ist.
3. **Voice / Audio:** Piper und vorhandene WebAudio-Pipeline jetzt; Qwen3-TTS und Kokoro als lokale Modelloptionen nach Runtime- und Hardwareprüfung.
4. **Edit / Master:** FFmpeg für Muxing, Schnitt, Untertitel, Transcoding und Social-Formate, mit LGPL/GPL-konformer Build-Konfiguration.
5. **Delivery:** MP4/H.264 für iPhone, Untertitel, Projekt- und Clip-Archiv, Download/Teilen.

## Priorisierte Modell- und Werkzeugauswahl

| Bereich | Kandidat | Lizenz / Status | ZERO-Entscheidung |
|---|---|---|---|
| Agenten / Planung | OpenCode v2 + dynamische Free-Model-Allowlist | Vorhandene Integration; OpenCode-Preflight prüft Input/Output/Cache-Preise auf exakt 0. Mehrere Modelle werden vom Anbieter als zeitlich begrenzt kostenlos markiert. | Beibehalten; Verfügbarkeit und Preise bei jedem Aufruf neu prüfen. Runtime/OAuth und persistente Speicherung bleiben Voraussetzung. |
| Bildgenerierung (Free-Cloud-Gate) | FLUX.1 Schnell | Apache 2.0; ZERO hat Cloudflare-Workers-AI-Adapter, aber Free-Kontingent und Zugangsdaten sind erforderlich | Nur mit aktivem Free-Plan-Gate, aktuellem Live-Test und gemeinsamem Neuron-Limit. Nicht als unbegrenzt kostenlos bezeichnen. |
| Lokale Bildbearbeitung | ZERO Canvas / WebGL | Eigener lokaler Code, keine API | Sofort verwendbarer Pfad; keine fotorealistische Text-zu-Bild-Diffusion. |
| Videogenerierung — stark | Wan 2.2 TI2V-5B | Offizielles Repo Apache 2.0; 720p/24fps; Consumer-GPU-Klasse, offizielles Projekt nennt RTX-4090 für das 5B-Modell | Höchste Priorität für einen späteren selbst betriebenen Adapter. Nicht auf iPhone ausführbar, keine kostenlose GPU-Infrastruktur vorhanden. |
| Videogenerierung — lange Clips | LongCat-Video 13.6B | MIT; T2V, I2V und Video-Continuation; Projekt beschreibt minutenlange Fortsetzung | Starker Kandidat für lange, zusammenhängende Sequenzen. GPU-/Speicherbedarf und Laufzeit auf eigener Hardware zuerst messen. |
| Video + Audio | LTX-2 / LTX-2.5 | LTX-2.x Community License, nicht pauschal Apache/MIT; LTX Desktop nennt für CUDA mindestens 24 GiB VRAM als Untergrenze der unterstützten lokalen Erzeugung | Technisch interessant, aber Lizenz- und Hardwareprüfung vor Integration. Keine Cloud-API oder bezahlte Gen Space Nutzung. |
| TTS / Stimme | Qwen3-TTS 0.6B / 1.7B | Apache 2.0; unterstützt Deutsch, Voice Design und Voice Cloning laut Modellprojekt | Für lokale/self-hosted Runtime vormerken; keine Gewichte oder Laufzeit derzeit in ZERO nachgewiesen. |
| TTS / leichtgewichtig | Kokoro 82M | Apache 2.0 | Als ressourcenschonende Option prüfen; bestehende Piper-Integration nicht ersetzen, bevor Qualitäts- und Laufzeittest erfolgt. |
| TTS / bereits vorhanden | Piper | Bestehender CPU-Worker und deutscher Thorsten-Stimmenpfad im Repository | Beibehalten; Worker bleibt aus, bis Hosting- und Betriebsressourcen tatsächlich kostenfrei sind. Stimmen-/Modelllizenzen einzeln beachten. |
| Transkription | Cloudflare Whisper large-v3-turbo | Vorhandener Adapter; Workers AI Free umfasst aktuell insgesamt 10.000 Neurons/Tag über Modelle, Reset 00:00 UTC. Mehrverbrauch erfordert einen Paid-Plan. | Nur mit Free-Kosten-Gates und Live-Test. ZERO muss bei erschöpftem Kontingent stoppen. Lokal Whisper.cpp als Offline-Option für spätere Runtime prüfen. |
| Musik | ACE-Step 1.5 | Repository MIT; Modellgewichte und deren konkrete Bedingungen separat prüfen; Projekt empfiehlt GPU, listet aber auch CPU-Backend | Kandidat für selbst betriebene Musikproduktion. Kein Nachweis für produktionsfähige CPU-Geschwindigkeit oder mobile Laufzeit. |
| Schnitt / Encoding | FFmpeg | LGPL 2.1+ im Standard; bestimmte optionale GPL-Komponenten ändern die Lizenzpflichten | Kernwerkzeug für Postproduktion. Vor Aufnahme in Runtime ein bewusstes LGPL-Build ohne GPL-Optionen und ein Lizenzinventar verwenden. |
| Mathematik-/Erkläranimation | Manim Community Edition | MIT | Guter CPU-fähiger Kandidat für programmierte Erklärfilme; Renderleistung muss gemessen werden. Noch nicht in ZERO installiert. |
| React Motion Design | Remotion | Free License für Einzelpersonen und gewinnorientierte Teams/Unternehmen bis einschließlich 3 Personen; laut aktueller FAQ sind kommerzielle Nutzung und automatisierte Renderings ohne Renderlimit erlaubt. Größere gewinnorientierte Organisationen benötigen für Automatisierungen Remotion for Automators (0,01 USD/Render, mindestens 100 USD/Monat). | Als bedingt kostenlos geeignete lokale Render-Engine aufnehmen: ZERO-Betreiber muss die Free-License-Kriterien erfüllen; keine Remotion-Cloud oder kostenpflichtige Automator-Lizenz verwenden. Vor produktivem Einsatz Lizenzstatus des Betreibers bestätigen. |
| Allgemeine programmierte Motion Graphics | HTML/CSS/SVG/Canvas | Web-Plattform-APIs | Jetzt bevorzugen: ohne Modellgebühr, direkt im Browser/iPhone, keine zusätzliche GPU-Infrastruktur. |

## Bewusst ausgeschlossen / nicht automatisch aktivieren

- **HunyuanVideo 1.5:** Die veröffentlichte Community-Lizenz schließt EU, UK und Südkorea aus. Für ZERO in Deutschland deshalb nicht für die Produktion einplanen.
- **Wan 2.1 im aktuellen GPU-Worker:** Der bestehende Worker ist technisch real, aber ein optionaler NVIDIA-GPU-Worker. Er erzeugt nur kurze Einzelshots und benötigt eine dedizierte GPU. Nicht starten oder in einen kostenlosen Cloud-Dienst verschieben.
- **LTX-2.5:** Nicht pauschal „Open Source“ oder „kostenlos kommerziell“ nennen. Die 2.x Community-Lizenz muss für das konkrete Produkt, den Einsatz und die Gewichte geprüft werden.
- **Remotion-Lizenz:** Nicht jeder Betreiber ist kostenlos berechtigt. Einzelpersonen und gewinnorientierte Teams/Unternehmen bis 3 Personen können laut aktueller Remotion-FAQ auch Automatisierungen kommerziell ohne Renderlimit betreiben; größere gewinnorientierte Organisationen benötigen die kostenpflichtige Automator-Lizenz. ZERO darf deshalb nur die lokale Engine nutzen, wenn der konkrete Betreiber die Free-License-Kriterien erfüllt. Keine Remotion-Cloud oder bezahlte Automator-Lizenz.
- **Beliebige Hugging-Face- oder Demo-Endpunkte:** Kein Produktionsfallback ohne prüfbare Lizenz, kostenfreie Nutzung, Privacy-Bedingungen, Quoten und einen echten Adaptertest.

## Was bereits im Repository vorhanden ist

- OpenCode v2 Bridge mit statischer Free-Model-Allowlist und Preis-Metadatenprüfung.
- Film Director, Serien-/Charakterkontinuität und Prompt-/Szenenpipeline.
- ZERO Video Studio mit Canvas + MediaRecorder, 20-Minuten-Zeitlimit, MP4-Prüfung auf Apple-Geräten und speicherschonender Szenen-Decodierung.
- Offline Motion Renderer mit textgesteuerter Themenwahl (Weltraum, Natur, Stadt, Technik/Wissenschaft, Finanzen, Mystery, Cinematic), bewegten Partikeln, Licht, Diagrammen, Skylines und Landschaftsformen; vollständig ohne Modell-API und externe GPU. Das sind programmierte Motion Graphics, keine fotorealistischen Diffusionsclips.
- Piper CPU Worker und deutsche Stimme; Worker-Hosting ist nicht automatisch kostenlos.
- Cloudflare FLUX, Whisper, GLM und Moondream Adapter samt Kosten-/Aktivierungs-Gates.
- Lokale prozedurale Music-/WebAudio-Funktionen.

## Wichtige Lücken vor echter End-to-End-Produktion

1. Im Produktions-Docker-Image sind derzeit weder FFmpeg noch Manim noch Remotion als ausführbare Produktionswerkzeuge installiert. Die ZERO-OpenCode-Bridge bietet aktuell nur Textgenerierung, keine Agentensitzung mit Terminalwerkzeugen.
2. Der Wan-2.1-Worker liegt in einem gesonderten GPU-Profil und benötigt NVIDIA-Hardware. Keine GPU darf automatisch gestartet oder kostenpflichtig angemietet werden. Wan 2.2, LongCat und LTX sind bislang Recherche-/Integrationskandidaten, keine ausführbaren ZERO-Adapter.
3. Ein erfolgreiches Quellcode- oder Modellkatalog-Listing beweist keine Inferenz. Die bestehenden Fail-Closed-Aktivierungsregeln bleiben bestehen.
4. Die 20-Minuten-Canvas-Ausgabe ist keine 20-Minuten-Diffusionsgenerierung. Fehlende Clips werden nicht als echte KI-Aufnahmen ausgegeben.
5. Die iPhone-Tests für 75–90 Sekunden, 20 Minuten, Audio/MP4, Safari-Speicherverhalten, Download und Wiedergabe bleiben Akzeptanztests.
6. Free-Tier-Kontingente, Tarife und Anbieterregeln können sich ändern. Der Studio-Code muss bei Kontingentende stoppen, nicht wechseln zu einem bezahlten Tarif.
7. Die Motion-Graphics-Engine wurde im Repository verdrahtet; Quellcode-Präsenz und statische Regressionstests ersetzen keinen echten Safari-/iPhone-Render- und MP4-Akzeptanztest. In dieser Arbeitsrunde wurden weder Build noch Tests noch ein physischer iPhone-Export ausgeführt.

## Recherchequellen (offizielle Projekte)

- OpenCode: https://opencode.ai/
- OpenCode live pricing / temporary free model labels: https://opencode.ai/docs/console/models
- Cloudflare Workers AI pricing (updated 18 Nov 2026): https://developers.cloudflare.com/workers-ai/platform/pricing/
- Wan 2.2: https://github.com/Wan-Video/Wan2.2
- LongCat-Video: https://github.com/meituan-longcat/LongCat-Video
- LTX-2 / LTX-2.5: https://github.com/Lightricks/LTX-2
- LTX Desktop Hardware-Kompatibilität: https://github.com/Lightricks/LTX-Desktop
- HunyuanVideo 1.5 Lizenz: https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5/blob/main/LICENSE
- FLUX.1 Schnell: https://github.com/black-forest-labs/flux
- Qwen3-TTS: https://github.com/QwenLM/Qwen3-TTS
- Kokoro: https://github.com/hexgrad/kokoro
- ACE-Step 1.5: https://github.com/ACE-Step/ACE-Step-1.5
- Manim Community: https://github.com/ManimCommunity/manim
- FFmpeg Lizenz: https://ffmpeg.org/legal.html
- Remotion Lizenz und Preise: https://www.remotion.dev/docs/license/pricing
- Remotion Free-License-FAQ (Einzelpersonen, Teams bis 3 Personen, Automatisierung): https://www.remotion.dev/docs/license/faq

## Produktionsregel

ZERO bleibt **0 €-first und fail-closed**. „Open weights“, „MIT“, „Apache“, „kostenloser Download“ und „kostenlose Demo“ sind nicht gleichbedeutend mit kostenloser Produktion. Aktiviert wird ein Provider oder Modell erst nach technischer Adapterprüfung, Lizenz-/Terms-Prüfung, aktuellem Kosten-/Quota-Nachweis und erfolgreicher Laufzeitprobe. Ein hardwareabhängiges Modell darf im Model Hub sichtbar sein, aber sein Status muss „eigene Hardware erforderlich / nicht live getestet“ bleiben, bis die Voraussetzungen erfüllt sind.
