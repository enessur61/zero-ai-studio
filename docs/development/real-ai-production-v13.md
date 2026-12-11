# Real AI production completion V13 — verified cache routing and result recovery

Base 24ed7a5b5b0b1924e03c2fe2c3a4fed7484a6d5a. This block addresses two concrete production blockers instead of adding local visual effects or generating another test film.

## Piper no-download production

The current worker previously advertised compatible metadata even if the pinned files were absent; first synthesis called download(). New runtime load validates both existing pinned local assets (exact sizes, MD5, pinned SHA-256 and structural configuration) and never deletes, repairs or downloads them. Existing explicit preload test keeps its separate download step in the existing download-gated CI path; no such step was run here. The ordinary public health stays lightweight. Authenticated health?verify_cache=true checks the cold cache or the already-loaded CPU session. The server requires cache-only-v1, verified cache/session and exact CPU-only provider evidence before fresh synthesis; old workers without the policy remain unverified. A new job with an unavailable cache is rejected before inserting a worker idempotency record, returning HTTP 412; completed/processing/conflict records remain recoverable. Studio-local cached responses remain independent of provider readiness. Remote replay still requires the existing explicit persistence confirmation and additionally the new no-download policy. No schema, storage, archive identity, model revision, license, quota or consent gate was relaxed.

The existing Film Director and Audio Studio AUTO router now prefer the loaded or verified cold cache ('cached') before the device runtime. Legacy 'unloaded' is not proof of available weights and no longer authorizes a worker job or fallback. The Film Director status distinguishes unavailable and unverified caches. Device-side explicit model preparation remains governed by its existing download/consent path; this block neither invokes it nor establishes device cache availability. No deployments; old deployed worker/server do not contain this change. A later authorized coordinated rollout needs an already provisioned pinned cache or a separately approved provisioning path. A cold verified cache is not proof of successful ONNX load or speech quality.

## Shared Qwen/LTX result transport

The original parser handled ordinary split CRLF; do not claim that as a reproduced failure. It did not handle CR-only SSE line endings, and rejected a single chunk of many valid small heartbeats before parsing them. The updated shared parser supports LF/CRLF/CR, carries trailing CR correctly across chunks and flushes the UTF-8 decoder at EOF. The 256000-character cap applies to each event and uncompleted remainder instead of a batch of valid heartbeat events. Incomplete/invalid completion, classified provider failures, explicit abort and result checkpoints remain fail-closed. No POST, retry, new provider, quota bypass or media generation. The actual native MP4 recorder path and V6–V12 modules are unchanged, not newly accepted.

## Evidence and limits

- Native Node 22.16.0: 2/2 targeted test groups pass, 198 newline/chunk-size combinations including multibyte German UTF-8, 10000 valid heartbeats followed by completion, oversized and unterminated event rejection. Exact reader excerpt 2021 UTF-16/FNV-1a 666ddcb3; exact new test excerpt 1319/4c966795; local error dependency stub used only for these success/size/incomplete tests (unchanged actual diagnostics source). No GPU request.
- Native Python: 5/5 targeted fixture tests pass against exact staged cache/get_voice (1200/5bb81b83), claim (1026/d98a55aa), init (999/823356a2), complete (459/16c26b1d), auth (427/710cc031), health (1276/ac771662) excerpts. Real FastAPI TestClient and temporary local SQLite fixture (no new infrastructure); controlled hash/config validator and CPU loader stubs because Piper and ONNX Runtime absent. Valid and corrupt cache, no-download behavior, CPU gate, authenticated cache verification, no new claim on missing assets and exact existing-result replay. No actual model bytes or voice inference.
- JavaScript isolate: 29 health/server branch assertions passed (20 metadata regression assertions plus actual changed server verification excerpt and UI/error wiring checks). 290 router assertions passed against exact updated router and existing media limits/exception class with TS annotations removed, including all status/runtime/text-length combinations, adapter call counts and new status integration. Tests updated in existing npm test and worker suites; no new Actions. Full tests/build, physical Safari, native recorder and new production generation not executed. Full checkout still unavailable in container; do not claim a full build.
- Public model card https://huggingface.co/Thorsten-Voice/Piper-Thorsten-CC0 confirms CC0-1.0 and commercial use for the named voice. Existing pinned revision and hashes unchanged. The exact runtime metadata URLs for Qwen, LTX 2.3 and LTX 2.5 Audio and the existing Piper worker health were inaccessible from the available web tool. Public source listings and docs do not prove current runtime state, remaining free quota or inference. No provider requests with inference, no weights fetched, no user data uploaded. Existing Render services still free, autoDeploy=no, previews off, branch unchanged for each service. No open candidate PR, all five workflow blobs unchanged. No paid fallback, trial, new service/database, Action or deployment. Throughput and credits not measured. Full OpenMontage/AGPL remains excluded until studio production is actually accepted.

Staged verified changed blobs:
- components/FilmDirectorView.tsx fa168703a27e3fa693c52c16252562e5838bc60b
- lib/intelligentModelRouter.ts 70418fe879ae210182fed39379c9e4256fe277dd
- lib/zeroGpuVideo.ts 10d9f3759e6ef0359f20b35a562f4f541e3728fe
- piper-worker/README.md 58f6a7c362a80e59fe91ec96d65d684a8e003ed3
- piper-worker/app.py 22394c118d122288521363db9477abf03c4399e1
- piper-worker/test_idempotency.py 329b9f2eb114499dd3e73a664cf40ca436fe3638
- piper-worker/test_local_synthesis.py ab00cea5ed0258012f625c69f13e5900068f210f
- piper-worker/test_model_cache.py 7d6681fbaf721835788fb025fdc5001c6b2a3d0a
- server.ts d4c89081c33ab2258fa616af7120e1527825fe01
- server/piperTtsHandler.ts b1cdd9877ce8f58cdf1c13e5550be3cb19977005
- server/piperWorkerHealth.ts 554bb7fa760e553be90c5b104b078783cdb35849
- tests/intelligentModelRouter.test.ts bbbe1a72e23d7500cd878384918e709ba7d86b43
- tests/piperWorkerHealth.test.ts d80231ef4059362af679baaa7071cfb12f8939cd
- tests/productionVoiceIdentity.test.ts 64e3402a3aa80cc37d0707e5c3b4625248ee5145
- tests/zeroGpuVideo.test.ts b9c3a135d5c07f7008c51f63f2d329e567d69cb4
