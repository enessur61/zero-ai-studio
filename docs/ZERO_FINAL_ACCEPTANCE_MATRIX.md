# ZERO – Final Acceptance Matrix

Stand: 2026-11-30  
Branch: `feat/zero-phase-closeout`  
Current MP4 presentation-time implementation and evidence: `docs/ZERO_MP4_PRESENTATION_TIMELINE.md`.

This matrix separates repository implementation from external acceptance. A green CI run does not prove a live provider, a physical iPhone, a production restore, or a release is operationally accepted.

## Phase status

| Phase | Scope | Repository status | Remaining acceptance |
|---|---|---|---|
| 1 | Inventory and backup foundation | Implemented | Operational backup evidence must be checked in the actual deployment environment before release. |
| 2 | ZERO Core and 0 EUR security architecture | Implemented; policy and PostgreSQL controls covered by CI | Verify actual deployment configuration and billing controls before any provider enablement. |
| 3 | Model Hub and adapters | Catalog and fail-closed activation policy implemented; 49 catalog entries and 12 auto-managed free-cloud entries covered by tests | Fresh live test per provider/model, verified license/terms and current free-tier/billing confirmation. No provider has been activated by this closeout. |
| 4 | Audio Studio and speech pipeline | Implemented in repository | Device/runtime acceptance for each selected native engine remains separate; no unverified local model weights are implied. |
| 5 | Persistent Memory | PostgreSQL persistence and backup/restore code present | Controlled restore rehearsal against an isolated, representative backup is outstanding. Do not run against production without explicit operational authorization and a rollback plan. |
| 6 | Image Studio | Local editing and bounded 2x upscale implemented and regression-tested | Vision and generative image features remain gated on a supported provider's live verification. |
| 7 | Video Studio | Local compositor, export and 1,200-second hard limit implemented; themed offline motion graphics derive scene motifs from title, location, time-of-day and narration context. New cloud-GPU generation remains hard-disabled. Long iPhone timelines use 720p/lower bitrates, scene-by-scene decoding and an optional Safari OPFS writable-stream spool with a bounded in-memory fallback; OPFS `getFile()` snapshots are handed forward directly without an extra `slice()` Blob wrapper, while the named share `File` remains browser-implementation-dependent for copy behavior. The verified-container share path invokes Web Share synchronously within the click activation, and download object URLs are revoked after a delayed cleanup even when anchor setup fails. MP4 validation checks classic and fragmented sample tables, exact stsc/stco/co64 and trun/tfhd/trex byte mapping, signed relative offsets, one-or-more mdat payloads per moof, missing payload bytes and cross-track/run overlap; only one sample-description entry is accepted; avc1/avc3 require a structurally consistent avcC (avc1 requires SPS/PPS), mp4a requires AAC-LC esds/AudioSpecificConfig matching sample-entry rate/channels, the first video sample must be sync, and fragmented files require ftyp/moov/mvex/trex initialization with consistent track IDs. These are codec-header plausibility checks, not H.264/AAC decoding; HEVC/AV1, WebM, Opus-in-MP4, ALAC/PCM and non-LC AAC remain outside ZERO's explicit H.264/AAC-LC MP4 contract. The renderer allocates scene boundaries against one cumulative 24-fps frame clock (avoiding per-scene fractional-frame loss) and reports the resulting CFR duration; the MP4 timeline validator now derives DTS from stts or tfdt/trun, derives PTS from signed/unsigned ctts and trun composition offsets, sorts bounded sample intervals to reject PTS gaps/overlaps, maps supported rate-1 elst edits, and reports explicit AAC priming/padding only when represented by an edit list. It checks DTS continuity, PTS start/end, mdhd decode duration, tkhd edited duration, mvhd longest-track duration, tfhd/trex defaults, multiple trun runs, A/V start/end drift and the 1,200-second ceiling before export success. Safari MediaRecorder fMP4 commonly has zero mvhd/tkhd/mdhd durations in its init moov; those zero values are treated as unspecified and final duration is derived from fragments. iTunSMPB and cslg are fail-closed pending explicit support; AAC priming/padding without edit-list metadata is reported as not signalled and is not guessed. A bounded 250,000-sample-per-track timeline cap covers the 20-minute 24-fps video plus 48-kHz AAC use case; larger tracks fail closed. Fragment sample ranges are restricted to mdat boxes after their own moof and before the next moof; a single moof may reference multiple following mdats. Five-second MediaRecorder Blob slices are concatenated byte-for-byte in event order (individual slices are not assumed playable) and the completed file is validated as a whole. After MP4 container/codec/timeline checks, the export gate now requires HTMLVideoElement loadedmetadata + canplay and requestVideoFrameCallback frames after seeks at start/middle/end. This proves representative browser video-frame decoding, not full-duration decoding. AAC track presence remains structural only; audioPlaybackVerified is always false until a human confirms audible output and A/V sync on the target iPhone. Physical Safari fixtures, full-length playback and listening acceptance remain required. Recorder stop is single-shot with a 60-second missing-stop watchdog; AbortSignal, hidden-document and pagehide events interrupt rendering, while image/video loading, audio activation and frame waits are abort-aware. OPFS setup/finalize/abort paths are serialized and blocked writes are actively aborted; failed post-render pipeline handoffs revoke the final Blob URL. | Physical iPhone acceptance for a full 20-minute render, Safari OPFS quota/cleanup, MP4 codec/audio playback, memory stability and saved-file playback remains outstanding. OPFS is browser-private staging, not direct access to Files/Photos. Procedural motion is not neural video diffusion. |
| 8 | Music Studio | Procedural audio and offline WAV export implemented | Product-level listening/acceptance on the target iPhone remains outstanding. |
| 9 | Character Engine | Character profiles and studio handoff implemented | End-to-end visual/voice consistency depends on the separately verified media engines selected for production. |
| 10 | Film Director | Multi-step film pipeline and scene handoff implemented | End-to-end production acceptance depends on image, voice and video engines that are actually available and verified. |
| 11 | Automation and web intelligence | Bounded plan creation and confirmation gate implemented and tested; confirmation does not execute work | Real execution modules and a supervised end-to-end practice run remain outstanding. Search grounding remains provider-gated. |
| 12 | Native iOS integration | Unsigned Simulator/device builds and 46 Swift 6 XCTest cases passed in historical CI; Core ML toolchain provenance audit passed | Install/run on the physical iPhone 16 Pro Max and validate actual on-device model inference with verified model artifacts. |
| 13 | OpenCode orchestration | Connected to ZERO BRAIN, Film Director and series dramaturgy through an authenticated server bridge; the live OpenCode chat catalog is discovered dynamically and only models with active status plus exactly zero input/output/cache price metadata are admitted | Runtime activation still requires a secured OpenCode server, authenticated account and persistent data storage. Free catalog availability and quotas are time-limited and can change. |

## Historical CI evidence

On the earlier revision `713f3e1f14acda9ddd230e71013b2735ac5345bc`, the three relevant workflow runs completed successfully:

- Full ZERO CI: `46277360727`
- PostgreSQL 16.16 Resource Guard integration: `46277360774`
- Native iOS build and toolchain audit: `46277360812`

The PR records six required green checks, including browser E2E, lint, application tests, PostgreSQL revision/concurrency integration, production build/server smoke, ARM64/Piper container smoke and Compose/Caddy validation. The native iOS workflow built unsigned Simulator and iPhone-device targets and passed 46 Swift 6 XCTest cases.

These are historical CI results for that earlier revision, not proof of production deployment or physical-device acceptance. The MP4 presentation-time and byte-mapping changes in this update are source-reviewed only and have not been built or tested in this session. Both MP4 presentation-time commits in this update use `[skip ci]`; no workflow was manually started. The PR description records that earlier migration-0012 commits automatically triggered pull-request workflows; their final results have not been independently revalidated in this review. Current verification is therefore source-level inspection only.

## Security and release gates

1. **PostgreSQL transition authorization:** Migration `0012_zero_trust_transition_authorization.sql` and its static/negative integration tests are present on this branch. They are not accepted as operationally verified until the exact branch head passes the PostgreSQL 16.16 integration and migration-runner tests. No migration has been applied to production, and this closeout does not authorize applying one.
2. **TLA+ trust:** Do not execute or enable the currently investigated TLA+ artifacts as a production trust root until the source, immutable release, artifact digest/signature and maintainer key binding are independently authenticated. The current evidence and blockers are documented in PR #124.
3. **Model/provider activation:** Keep providers disabled until a fresh live test, verified terms, free-tier status and all shared/provider-specific cost gates are independently confirmed. No paid fallback.
4. **Physical iPhone:** Run the app on the actual target device; verify installation, permissions, memory behavior, audio/video paths and real inference using authenticated model artifacts.
5. **Memory recovery:** Rehearse restore on an isolated database copy, validate row counts/integrity and document rollback before any production restore procedure.
6. **Automation:** Execute only allowlisted local actions in a supervised practice run; prove that external actions remain confirmation-gated and that failures/retries are safe.
7. **Release:** Review and merge the stacked PRs in dependency order, then perform a separately authorized deployment and production smoke test. This closeout does not authorize merge or deployment.

## Current safety boundary

- PR #124 remains Draft and unmerged; PR #123 remains unchanged and Draft.
- Issue #71 remains untouched.
- No production migration, production restore, deployment, Render operation, provider call, paid service or GPU reservation was performed.
- No physical iPhone test is claimed.


## OpenCode v2 bridge

The current branch contains an authenticated OpenCode server adapter for ZERO BRAIN. It discovers the live OpenCode chat catalog and admits a model only when the provider is `opencode`, the model is enabled and active, and every reported input/output/cache price tier is exactly zero. The known model IDs are preference-ranked, not a closed allowlist; newly published models can qualify only through the same live metadata gate. OpenCode v2's stateless text response contains no per-request cost field, so ZERO relies on preflight price metadata and does not claim independent per-request cost reporting. No alternate provider is used on failure.

Runtime activation is still environment-dependent: a reachable HTTPS OpenCode v2 server, HTTP Basic Auth password, and a connected OpenCode free-model account are required. The branch does not include credentials and this integration has not been exercised against a live OpenCode server.


## OpenCode v2 runtime

The production Docker image now installs the pinned OpenCode v2 CLI (2.4.2). When enabled with a long server password, ZERO starts the OpenCode HTTP server on loopback and proxies only models admitted by the live, exact-zero pricing gate through the authenticated ZERO API. The server is not exposed as a public port. External HTTPS OpenCode servers remain supported.

Persistence of OpenCode's own auth/session data depends on the hosting filesystem. Platforms with ephemeral storage may require re-authentication after a restart; this has not been validated on the current hosting service. The runtime server has not yet been deployed or exercised in this session.


The preference order currently includes known free chat models such as MiMo, DeepSeek V4.1 Flash, Nemotron 3.5, Big Pickle, Tidepool, Seaglass, Iceman, Beam, Flint 40B and Hy4 Flash. This list does not restrict discovery: any live catalog model can be surfaced if and only if it passes the same provider, enabled/active and exact-zero input/output/cache pricing checks. A model that fails any check is rejected before generation.

## Batch 56 repository audit snapshot — 2026-12-01

- Full repository/Actions review: `docs/security/ZERO_REPOSITORY_AUDIT_BATCH56.md`.
- Exact 44-wheel PyPI supplier inventory: `docs/security/ZERO_PYPI_SUPPLIER_ALLOWLIST_V1_2.json`; all approvals remain empty and fail-closed.
- Migration 0012's witness-vote test now distinguishes `WITNESS_OPERATOR` submission from independent `RESULT_VERIFIER` verification; the PostgreSQL workflow path filter now covers migrations 0006–0012.
- Llama UI performance/licensing copy now reflects the missing weights, signed source revision, license acceptance and real-device evidence. Both Core ML catalog entries remain disabled and untested.
- PR #124 remains Draft, divergent and unmerged. Follow-up CI is required before any migration or release decision.
