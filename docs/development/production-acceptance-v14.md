# V14 — local model cache readiness and safe MP4 handoff

Base 53b89eb8107f503b2d5d19cd77512032734d0693. V14 closes two actual gaps in existing production entry points rather than adding animation effects, providers or diagnostic films.

## Local Thorsten CC0

V13 verifies the own-worker cache but AUTO could still route to the device based solely on browser Worker support, leading to implicit model/phonemizer downloads. The pinned ONNX and three phonemizer files now share the existing immutable manifest and cache name. Read-only cache proof validates exact lengths and SHA-256 using Web Crypto for complete entries or an entire set of existing resumable blocks. Partial/corrupt caches are preserved; no GET, write, deletion, or promotion in the read-only helper. Checks are sequential; in-memory inference revalidates the bytes to catch eviction between proof and load. A cache-only worker request carries the same policy for all four artifacts. Explicit standalone local synthesis keeps the existing resumable preparation path, not invoked in this block. Film Director production (including resumed or explicitly selected device voice) and Audio Studio AUTO use only cache-verified device production; new films without voice skip the voice preflight. Existing archive/lazy readiness contract remains, so fully archived narration needs no model cache check on resume. The initial successful device preflight is reused within the attempt; the worker independently checks again. Actual ONNX load and voice quality remain unverified. No new models or changes to existing model IDs, pins, voice/archive signatures or export recording contracts.

## Native MP4 handoff

Film Director previously discarded its validated original Blob after a dispatched Safari download or new-tab request, neither of which confirms success. Both handoff branches now keep the original preview/Blob for a repeated explicit download; a new explicit release control can free it. Native share promise resolution still releases the temporary preview as before (not a proof of file saving). Existing project/share identity and single-flight guard preserved. No new full-size Blob copies, regeneration, codec fallback, upload, recorder or storage. Retaining the preview consumes its existing memory until release, project switch, replacement or component cleanup; it is not persistent across reload/OS eviction. Video Studio already retains its result and is unchanged. User-facing status distinguishes unconfirmed download from handoff. No new MP4 generated or physical iPhone test.

## Verification

- Exact staged download module and full existing test file executed using Node 22.16.0 with TS transformation: 9/9 tests pass, including the six original tests with controlled response fixtures and three new cache-only regressions. Real Node SHA-256, Blob, Response and abort behavior; empty/corrupt/complete/chunked cache, no fetch/mutation in cache-only, existing explicit download path preserved. Targeted strict tsc passed on the exact module.
- Exact staged videoShareLifecycle.ts, unchanged videoStudioProjectLifecycle.ts (blob 06f165e47c46e704658399f64032bcf5c9dd2980) and full extended videoStudioExportLifecycle.test.ts executed with native Node: 1/1 test file passed, existing controller/project/share lease regressions plus all handoff outcomes and retained Blob retry. Targeted strict tsc passed on both lifecycle modules.
- 55 additional JS isolate assertions against exact staged manifest and extracted actual cache-check/Film Director completion branches after removing TS annotations, controlled cache/runtime callbacks and static forwarding checks (not a browser UI render or model). Verified all four pins, missing artifacts, cancellation, worker/cache absence, policy propagation and both handoff branches.
- Local read-only model file search in /tmp, /mnt/data, /root/.cache and /home/oai/share found no ONNX/safetensors files over 1 MiB. No claim about physical device caches. Public Qwen, LTX 2.3 and LTX Audio runtime URLs again inaccessible from available web tool; no actual current GPU state/quota or generation proof. No authenticated worker cache evidence or remote inference. Existing V12 local FFmpeg composition proof remains distinct from native Safari MediaRecorder. No new diagnostic film. Full checkout/app build and physical Safari/native MP4 decode/save remain unverified.

Five workflow blobs unchanged, no open candidate PR, three existing Render services free with autodeploy and previews disabled on other branches. No additional costs, trials, servers, databases, Actions, model-weight downloads, inference calls or deployments. Throughput and credit savings not measured. OpenMontage full pipeline remains gated.

Verified changed source/test blobs:
- lib/resumablePinnedDownload.ts 7abb375ae2e875ce6b6297578af2cabe8645e38e
- tests/resumablePinnedDownload.test.ts c434d271912c4d58c5334adf22145eb30e5420e9
- lib/devicePiperContract.ts ed242448f7bbfa171127e74fa3155d1ab710b2bb
- lib/devicePiper.ts 3ae49073f370fba2037e1518b4f084f7b664f628
- lib/devicePiper.worker.ts 0e4bae45af5f4d8ffa82de79a1bb5ed4f708ce66
- components/FilmDirectorView.tsx 56729e665d4ca879509b43832d956bb29685a40e
- components/AudioStudioView.tsx 4f420c6c54218f4b964567236ab0e19f571e4a16
- lib/videoShareLifecycle.ts 7c1af2830cc35efa51569a6983c84b27a596cd01
- tests/videoStudioExportLifecycle.test.ts 6d8e66c7c1557410b61b975c61dd32f492448fdc
