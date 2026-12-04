# ZERO Repository Audit – Batch 56

**Stand:** 2026-12-01  
**Repository:** \`enessur61/zero-ai-studio\`  
**Geprüfter Arbeitszweig:** \`feat/zero-phase-closeout\`  
**Audit-Grenze:** GitHub-Quellstand, vollständige verfügbare Actions-Joblogs und CI-Artefakt; keine Produktionszugriffe.

## Pull Requests

| PR | Stand | Befund |
|---|---|---|
| [#123](https://github.com/enessur61/zero-ai-studio/pull/123) | Draft, offen | Core ML Actor-Isolation; Head \`1c867240\`; Branch gegen Release-Branch mergebar |
| [#125](https://github.com/enessur61/zero-ai-studio/pull/125) | Draft, offen | Piper CPU-only Provider-Enforcement; Head \`649786f0\`; Branch gegen Release-Branch mergebar |
| [#124](https://github.com/enessur61/zero-ai-studio/pull/124) | Draft, offen | 103 geänderte Dateien, Migrationen 0005–0012 und Video-Lifecycle; Head vor diesem Audit \`4749421e\`; **mergeable=false**, Branch diverged (553 ahead / 11 behind) |

Es wurde kein neuerer PR oberhalb #125 gefunden. PR #124s Titel nennt noch Migrationen 0005–0011, obwohl Migration 0012 enthalten ist.

## Geprüfte GitHub-Actions und vollständige Logs

- [#46368288219 – ZERO AI STUDIO CI für PR #123](https://github.com/enessur61/zero-ai-studio/actions/runs/46368288219): alle drei Jobs erfolgreich (\`verify\`, ARM64 Node/Piper, Compose/Caddy). In \`verify\`: TypeScript \`tsc --noEmit\`, \`npm test\`, PostgreSQL-Revision/Concurrency, ZERO Resource Guard PostgreSQL, Vite-Produktionsbuild, Chromium-Browser-E2E und Production-Server-Smoke-Test erfolgreich.
- [#46368288204 – iOS und Toolchain-Audit für PR #123](https://github.com/enessur61/zero-ai-studio/actions/runs/46368288204): beide Jobs erfolgreich. 46/46 Swift-XCTest; Simulator-Debug- und iPhone-Device-Release-Build erfolgreich, beide ohne Codesignierung; unsigned IPA erstellt. Toolchain-Audit und XcodeGen-Quellbuild erfolgreich.
- [#46296964133 – ZERO CI für PR #125](https://github.com/enessur61/zero-ai-studio/actions/runs/46296964133): alle drei Jobs erfolgreich. Enthält den getrennten Piper-Health-Vertrag und die echte ARM64-Offline-Synthese.
- [#46281384189 – älterer CI-Lauf für PR #124](https://github.com/enessur61/zero-ai-studio/actions/runs/46281384189): \`verify\` fehlgeschlagen; ARM64- und Compose/Caddy-Jobs erfolgreich. Konkrete Ursache: \`tests/zeroTrustTransitionAuthorizationMigration.test.ts\` verlangte \`WITNESS_OPERATOR\` in Migration 0012.
- [#46281384229 – PostgreSQL-Integration für PR #124](https://github.com/enessur61/zero-ai-studio/actions/runs/46281384229): \`npm test\` scheiterte am selben veralteten Assertion-Text. Beide eigentlichen PostgreSQL-Migrations-Integrationstests wurden übersprungen; dies ist **kein** bestandener Migrationstest.
- [#46281384194 – iOS/Toolchain für PR #124](https://github.com/enessur61/zero-ai-studio/actions/runs/46281384194): beide Jobs erfolgreich; 46/46 XCTest und unsigned Simulator-/Device-Builds.

Der letzte PR-#124-Head vor diesem Audit war Commit \`4749421eea5b2fc2547233a0507b0587a2e6014a\` mit \`[skip ci]\`; dafür existierte kein Actions-Lauf. Dieser Audit-Commit verwendet bewusst **kein** Skip-CI-Tag, damit Folgeprüfungen anlaufen.

## Konkrete Korrekturen in diesem Commit

1. **Migration 0012:** Der statische Test prüft die Rollentrennung korrekt: Migration 0011 beschränkt das Einreichen einer Witness-Stimme auf \`WITNESS_OPERATOR\`; Migration 0012 verlangt für den unabhängigen Übergang/Verifikationsschritt \`RESULT_VERIFIER\`. Ein Witness-Operator darf seine eigene Stimme nicht verifizieren.
2. **PostgreSQL-Workflow-Trigger:** Der Path-Filter umfasst jetzt Migrationen 0006–0012 sowie die zugehörigen statischen Migrationstests. Änderungen an späteren Trust-Migrationen können den dedizierten PostgreSQL-Workflow nicht mehr unbemerkt umgehen.
3. **Llama-Modellkatalog:** Unbestätigte Tok/s-, RAM- und Neural-Engine-Aussagen wurden aus den 1B-/3B-Einträgen entfernt. Die Einträge kennzeichnen das iPhone als Zielgerät, geplante Fähigkeiten und die fehlende Gerätevalidierung. Der Lizenzhinweis nennt Community License, AUP und die zusätzliche Lizenzschwelle, ohne eine pauschale kommerzielle Freigabe zu behaupten.
4. **PyPI-Matrix:** Neue Version 1.2.0 ergänzt die 16 bislang nicht klassifizierten Wheels und bindet alle 44 Lock-Einträge an exakte SHA-256-Werte. Die Freigabelisten bleiben leer. Ein neues Python-Unittest prüft Lock-Hash, 44/44-Abdeckung, Statuszahlen und leere Freigaben; die Ausführung wartet auf Folge-CI.

## Technische Prüfergebnisse

### TypeScript, Build, Server/API und Browser

Auf PR #123 bestanden \`npm run lint\` (inklusive \`tsc --noEmit\`), \`npm test\` und \`npm run build\` (Vite). Der Produktionsmodus-Smoke-Test prüfte unter anderem PostgreSQL-Sessionauthentifizierung, Origin-Schutz für Login/Logout, Logout-Widerruf, Eigentümer-/Principal-Grenzen, Idempotenz, Provider-Sperren und 32 authentifizierte parallele Lesezugriffe über zwei Serverprozesse. Der Chromium-E2E-Lauf deckte Model Hub, Image Canvas, Video Studio, Audio, Music SFX, Film Director, Projects, Memory und Automation ab; externe Origins und nicht freigegebene Provider-/GPU-Aufrufe blieben blockiert.

Im Quellcode: HttpOnly-/SameSite-Strict-Sessioncookie, Secure-Flag in Produktion, HMAC-signiertes Token plus serverseitiger Session-Digest, PostgreSQL-basierte Login-Rate-Limitierung (8 Versuche / 15 Minuten), exakter Same-Origin-Schutz für Login/Logout, Auth-Gate vor JSON-Parsing, Projekt-Ownership-Middleware und Sicherheitsheader. CSP steht weiterhin auf **Report-Only**; das ist ein offener Hardening-Punkt, kein erzwungener CSP-Schutz.

### PostgreSQL

Die PR-#123-Revision-/Concurrency- und Resource-Guard-Integrationen bestanden gegen eine isolierte CI-PostgreSQL-Instanz. Der protokollierte „injected ZIP pool connection failure“ war ein absichtlich injizierter Fehlerfall; die anschließenden Restore-/Concurrency-Assertions bestanden. Die neuen Trust-Migrationen 0005–0012 sind für den aktuellen PR-#124-Head noch nicht durch einen erfolgreichen dedizierten PostgreSQL-Lauf belegt. Der Path-Filter ist jetzt korrigiert; Folge-CI muss dies bestätigen.

### Piper – Health getrennt von echter Offline-Synthese

- **Health/Policy (PR #125):** ARM64-Health mit Token HTTP 200; fehlender Token HTTP 503; falscher Bearer-Token HTTP 401. Die API meldet als zulässigen Provider ausschließlich \`CPUExecutionProvider\`, \`CPU_ONLY\` und bis zum Laden eine leere aktive Providerliste. Beim Laden wird die tatsächliche Session-Providerliste strikt auf exakt CPU geprüft.
- **Echte Synthese (PR #125):** Pinned Thorsten-Modell und Config wurden validiert; ARM64-Test lief mit \`--network none\` und read-only Cache. Der Test \`test_real_pinned_voice_synthesizes_without_network\` bestand und erzeugte nichtleere 22,05-kHz-Mono-PCM-WAV-Ausgabe. Der zweite Lauf nutzte den Cache ohne Netzwerkzugriff.
- **Wichtige Branch-Grenze:** PR #124 enthält diese PR-#125-Änderung noch nicht. Sein aktuelles \`piper-worker/app.py\` setzt \`ONNX_PROVIDERS = ort.get_available_providers()\` und kann Azure neben CPU melden. PR #125 muss vor einer Freigabe von PR #124 integriert oder separat in dessen Basis übernommen und erneut geprüft werden. Der verfügbare Provider im ONNX-Runtime-Build ist nicht gleich dem tatsächlich aktiven Session-Provider.

### iOS / Swift / Core ML

Xcode 16.4 / iOS SDK 18.5: 46 XCTest bestanden (25 Artifact-Import-/Trust-Tests, 9 Inference-Session-Tests, 12 Native-Adapter-Safety-Tests). Simulator- und iPhone-Device-Build erfolgreich, jedoch **unsigned**; IPA ist nicht signiert und kein Nachweis einer Installation auf einem echten iPhone. Kein echter iPhone-, Safari- oder Neural-Engine-Laufzeittest.

### PyPI-Supplier-Policy und Build-Provenienz

Der CI-Artefakt-Snapshot [Run #46368288204](https://github.com/enessur61/zero-ai-studio/actions/runs/46368288204), Artifact \`15352969463\`, wurde heruntergeladen und ausgewertet. Das eingebettete Lock hat SHA-256 \`65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd\`; alle 44 Wheel-Namen/Versionen/Hashes stimmen mit dem Audit-Artefakt überein.

- 44 Wheels insgesamt; 25 PEP-740-Attestierungen mit Sigstore erfolgreich verifiziert.
- 19 Wheels: PyPI Integrity API HTTP 404, keine Attestierung; 0 kryptografische Verifikationsfehler.
- Davon 3 kritische Ausschlüsse (\`coremltools\`, \`torch\`, \`safetensors\`) und 16 explizit unklassifizierte Wheels.
- 25 Attestierungen belegen Publisher-Identität, nicht automatisch vollständige Supplier-Freigabe. S4 bleibt teilweise, S5 bleibt für mehrere Publisher unbestätigt, S6 ist nur für \`pydantic==2.14.4\` exakt wheelgebunden verifiziert; S7 bleibt \`NOT_GRANTED\`.
- \`approved_publishers=[]\`, \`approved_wheels=[]\`; 0 Supplier-Freigaben.
- CPython 3.12.10 Installer-Signatur/Notarisierung und Runtime-Hashprüfung erfolgreich; \`pip check\` ohne defekte Requirements; XcodeGen aus festem Quellstand gebaut.

Die vollständige 44-Wheel-Inventarliste steht in \`ZERO_PYPI_SUPPLIER_ALLOWLIST_V1_2.json\`. Es wurde keine Supplier-Freigabe erteilt.

### Llama-Quellherkunft, Revision, Gewichte und Lizenz

Die offiziellen Meta-Modellseiten für Llama 3.2 1B/3B Instruct sind auffindbar. Im Repository gibt es aber nur Validator-/Testcode und synthetische Fixtures, kein echtes Source-Manifest mit unveränderlicher Meta-Revision, keine tatsächlich verifizierten Gewichts-/Tokenizer-SHA-256-Werte, keine signierte Meta-Publisher-Bindung und keinen Lizenz-/AUP-Akzeptanzbeleg. Der CI-Test nennt ausdrücklich „synthetic fixtures only“. Es wurden keine Llama-Gewichte heruntergeladen und keine Konvertierung gestartet.

Der Modellkatalog bleibt für beide Varianten \`enabled=false\`, \`hasRealAdapter=false\`, \`testPassed=false\`, Status „Installation erforderlich“. Die korrigierten Texte vermeiden unbestätigte Leistungs- und pauschale Lizenzbehauptungen.

### Kostenlose Modelle und kostenpflichtige Fallbacks

Die Serverpfade verlangen explizite Free-only-Freigaben: Gemini nur mit \`ZERO_GEMINI_FREE_TIER_ONLY=true\`; Cloudflare nur mit bestätigtem Workers-Free-Plan und den zugehörigen Freigaben; OpenCode prüft Provider-ID und exakte Nullpreise. Kontingent-/Providerfehler stoppen vor dem Aufruf; im geprüften E2E wurde kein kostenpflichtiger Fallback und keine Provider-/GPU-Generierung ausgeführt. Live-Providerstatus ist damit nicht bewiesen; die Cloud-Modelle bleiben bis zur Nutzerkonfiguration und Live-Verifikation deaktiviert.

## Branch-Schutz und offene Blocker

- Repository-Regelsatz 27659023 ist aktiv für Default-/Main- und Release-Branch: PR, Review-Thread-Auflösung, erforderliche CI-Statuschecks, keine Non-Fast-Forward-Updates, kein Bypass, Squash-only. Er verlangt **0** Approvals.
- Kein Repository-Tag-Regelsatz wurde gefunden. Der PR-#124-Basisbranch \`fix/coreml-session-actor-release\` liegt außerhalb dieses Regelsatzes.
- Externe PyPI-Publisher: Branch-/Tag-Schutz ist laut Supplier-Matrix nur teilweise verifiziert; fehlende Daten bleiben fail-closed.
- PR #124 ist weiterhin divergent und nicht mergebar. Keine automatische Rebase-/Merge-Aktion ausgeführt.
- CSP ist Report-Only.
- Signierung, echtes iPhone, echtes Browser-Safari, Live-Providerzugänge, tatsächliche Llama-Revision/Hashes und Lizenzakzeptanz fehlen.

## Nächster konkreter Schritt

Für den aktuellen PR-#124-Head zuerst die GitHub-Actions-Läufe manuell auslösen und vollständig abwarten. Der korrigierte Migrationstest, das neue 44-Wheel-Unittest und die dedizierte PostgreSQL-Integration für Migrationen 0005–0012 müssen grün sein. Danach PR #124s Branch-Divergenz kontrolliert mit seiner Basis abstimmen und PR #125s CPU-only-Patch integrieren; erst dann erneut vollständige CI und iOS-/XCTest-Läufe bewerten. Kein Merge, Deployment, Produktionsmigration oder Produktionsdatenzugriff wurde ausgeführt.
