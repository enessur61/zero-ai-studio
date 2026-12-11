# ZERO OPENMONTAGE OMEGA FUSION V1 — inventory, qualification and executable transfer

Pinned sources: [OpenMontage ba0f204eabf9e9e7ecbc7ad2f14a0c4988e39745](https://github.com/OpenMontageInc/OpenMontage/tree/ba0f204eabf9e9e7ecbc7ad2f14a0c4988e39745); ZERO base bcb28043ceb2cba41d1ebbdd6325b9c8d81d7c84. Scope: complete recursive Git path/hash metadata, selected manifest/guide review, all 13 pipeline manifests, and an independently sourced executable audio integration. This is **not** a completed content, dependency, legal or runtime audit of 1,782 distinct contents.

## Inventory

The machine-readable [omega-fusion-inventory.json](omega-fusion-inventory.json) contains every tracked blob path, SHA, size, mode, category and review status (2,285 paths / 1,782 unique hashes / 503 duplicate path entries). 141 SKILL.md paths / 97 distinct entry hashes; 236 tools-directory files (not 236 verified tools); 13 pipeline definitions (12 production + one smoke). Deduplicate by blob SHA, and preserve path context for licensing/activation. Default: metadata-only, no import. License, README, agent guide, config, provider guide, Python requirements/setup, Remotion package and pipeline manifests are selected inspected inputs. All other files remain queued for individual provenance/content review.

The [root license](https://github.com/OpenMontageInc/OpenMontage/blob/ba0f204eabf9e9e7ecbc7ad2f14a0c4988e39745/LICENSE) is AGPLv3. Do not copy its project-specific source, instructions, skill prose, schemas or pipeline definitions. Independently licensed third-party components must be retrieved from their own original upstream repositories and qualified by exact version, source/license hashes, dependency closure, local resource envelope and actual integration test. The independent license of a library does not establish a model's weights/license, endpoint availability or commercial usage rights. No automatically loaded instructions from upstream.

## Pipeline crosswalk (existing ZERO, not equivalence)

| Pipeline | ZERO status | Gap |
|---|---|---|
| animated-explainer | partial | Local data film, procedural motion, subtitles; no full Remotion engine. |
| animation | partial | Local 2D/3D actor and procedural animation; no neural motion acceptance. |
| avatar-spokesperson | partial | Existing SadTalker/LTX audio adapters; model readiness and quality unconfirmed. |
| character-animation | partial | Local BVH, rig, role clocks, ensemble, LTX audio; no complete capture/retarget or neural acceptance. |
| cinematic | partial | Existing Film Director, continuity, strict full-clip graph, voice/export checkpoints; real film acceptance open. |
| clip-factory | partial | Existing imported clips and export; automatic highlights/source-media analysis not confirmed. |
| documentary-montage | partial | Local data film and authored/imported clip composition; stock discovery and corpus retrieval not integrated. |
| framework-smoke | excluded | Upstream framework-specific test; no copied test or runtime. |
| hybrid | partial | Local storyboard, archive-cut and real clips supported as separate modes; not full upstream parity. |
| localization-dub | partial | German role TTS and scene audio; transcript/translation/dubbing workflow not end-to-end. |
| podcast-repurpose | open | No proven autonomous podcast highlight extraction and reformat workflow. |
| screen-demo | open | No proven autonomous screen capture and synthetic demo pipeline. |
| talking-head | partial | Existing portrait/audio-driven routes; live readiness, full timeline and motion acceptance open. |

## Cost and tool qualification

OpenMontage defaults to a nonzero USD budget; do not copy this policy. Its agent-guided stage selection and tool catalog are useful research, not authorized execution. Cloud/provider SDKs, billed endpoints, quota extension, trial credits, new servers and local GPU/model downloads are excluded. Existing ZERO Film Director, model router, ordered media work, task/recovery and archive identities remain authoritative. No new provider activated. Pexels/Pixabay stock discovery may be researched independently later: require verified free terms, asset rights and consent before integration; neither a replacement for neural character video nor approved here. Existing local Piper only when loaded or cache-proven and licensed; current Qwen/LTX routes require public metadata plus existing free guard/consent. Official [ZeroGPU terms](https://huggingface.co/docs/hub/spaces-zerogpu) list 120 GPU seconds unauthenticated and 300 for free accounts per quota period; three exact runtime URLs not retrievable here. No actual remaining quota, model availability, quality or permanent service capacity claim. Commercial/paid OpenMontage adapters remain blocked; never use account credits or paid fallback.

## Direct original source transfer in this block

Independent upstream [HyperFrames revision f5b57c46](https://github.com/heygen-com/hyperframes/tree/f5b57c46a5a8514ab4d3a26066c535a6865afd0e), Apache-2.0. Selected exact original peak kernel/truePeak from packages/core/src/audioAnalysis.ts (blob 0d8bdbbfb8888fb34fc6a1485a4d6bf2961e49e7), audioDbToGain/audioGainToDb from packages/core/src/audioGain.ts (blob 2974388cc95d177b7a3fd80b56a93750ec651ce2). Full original license matches existing docs/licenses/hyperframes-APACHE-2.0.txt blob ae06b37e1c5116ccfaa615ac25ec1aabf5658d8c. Only provenance and export added. Original functions execute in new ZERO masterAudioHeadroom integrated into existing compositor; all voice/music/effect gain envelopes remain on their existing clock. Per-buffer reuse, bounded 4x interpolation for short PCM, otherwise sample peak; conservative weighted envelope sum and uniform attenuation toward -1 dBFS estimated reserve. No PCM rewrite, added delay, additional inference, new provider or extra runtime dependency. This is not a guaranteed decoded AAC true-peak measurement; it does not repair previously distorted TTS. Native Node 22.16 5/5 tests and strict isolated TypeScript passed; actual PCM, gain conversions, existing envelopes and 12,001 independently evaluated timestamps. Exact pinned-source subset, not full checkout. Ten compositor source anchors and two registration edits verified statically. Full app build, browser/iPhone, listening and actual new MP4 not verified.

## Next qualification

Prioritize existing media execution, independent permissive audio/animation components and functional source-media editing before more isolated helpers. Inspect the remaining unique skill/tool bodies only to locate independent original sources and functional gaps; do not copy AGPL instructions. No Remotion full import without license/usage/runtime verification. No existing archived media changed. No added cost, trial, server, database, Action, model-weight download, paid API, new diagnostic film or deployment.
