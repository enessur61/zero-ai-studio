# ZERO – Free AI Media Stack: Research and Integration Decisions

**Research date:** 2026-11-29  
**Product constraints:** no paid APIs, no paid fallback, no rented/cloud GPU, iPhone-first access, MP4 export up to 1,200 seconds.

This document distinguishes software/model licence cost from the compute and hosting required to execute it. Open weights do not make GPU time, storage, bandwidth, or hosting free.

## Integrated in this revision

- OpenCode's live chat catalog is now discovered dynamically instead of being restricted to the eleven model IDs known when ZERO was implemented.
- ZERO admits a model only when the provider is exactly `opencode`, the model is enabled and active, and every reported input/output/cache price tier is explicitly zero.
- ZERO BRAIN now renders every model returned by that verified live catalog. A model ID being syntactically valid is not enough to execute it; the server repeats the live zero-price check before generation.
- The previous preferred-model order is retained for known models; additional eligible models are listed after them.

## Recommended free stack

| Capability | Candidate | Decision | Important condition |
|---|---|---|---|
| Agent/orchestration | OpenCode | Core | Discover provider models live; reject unknown or non-zero pricing. Free catalogue availability and quotas can change. |
| Text-to-video / image-to-video | Wan 2.2 TI2V-5B | Preferred open-weight video candidate | Apache-2.0 weights; requires a suitable local NVIDIA GPU and substantial RAM/storage. Not executable on the iPhone or an ordinary CPU web host. |
| Character animation | Wan 2.2 Animate | Candidate | Apache-2.0 repository; same GPU constraint and additional workflow/model-weight requirements. |
| Text-to-image | FLUX.1 [schnell] | Preferred permissive image candidate | Apache-2.0; 12B parameters. Local GPU compute and model storage are still required. Do not substitute FLUX.1 dev weights: those use a non-commercial licence. |
| Speech synthesis | Existing Piper worker | Keep | Piper software is MIT-licensed, but each voice model has its own model-card/licence terms. The upstream rhasspy repository is archived; assess maintained successors separately before switching. |
| Speech transcription | Whisper | Candidate for offline transcription | Whisper code is MIT-licensed; local inference still needs CPU/GPU capacity and model files. |
| Video assembly/transcoding | FFmpeg | Core utility candidate | LGPL by default, but optional GPL components/build configurations change obligations. Verify the exact binary build and notices before bundling/distributing it. |
| Procedural animation | Manim / SVG / Canvas / Web Animations | Candidate | Suitable for explanatory and motion-graphic content; does not create photorealistic generative footage. |
| Remotion | Do not make it the core automated renderer | Excluded from the zero-cost core | Official pricing lists a per-render charge for automated video products, even though creator use has a free tier for eligible individuals/small companies. |

## Explicit exclusions

- HunyuanVideo 1.5 and MiniMax H3 are excluded from the ZERO EU stack because their cited community licences exclude the EU.
- Hosted video APIs such as Kling, Runway and other metered services are excluded unless a genuinely no-charge, no-card, no-credit, no-auto-billing tier is independently verified and explicitly approved by ZERO's cost gate.
- No rented GPU, cloud GPU, paid fallback, or hidden provider routing is allowed.
- Remotion automation billing is not compatible with ZERO's strict zero-cost requirement.

## Current implementation boundary

The repository already has a browser-side scene compositor, an MP4 export path, Piper worker code, OpenCode orchestration, and a legacy optional Wan worker. The Wan worker is not an available free production path: the current product policy hard-disables GPU execution, and the worker's existing checkpoint is Wan 2.1 T2V-1.3B rather than Wan 2.2.

The iPhone is the control surface, not a practical host for large diffusion video models. With no user-owned PC/GPU and no cloud GPU, ZERO can still produce procedural animations, compose user/generated assets, synthesize supported speech, edit and export videos; it cannot honestly promise unrestricted photorealistic prompt-to-video generation.

## Acceptance gates before enabling any new engine

1. Confirm the exact model weights, version, licence, voice/asset licences and commercial-use terms.
2. Confirm the engine runs on a permitted device without paid compute or an implicit hosted endpoint.
3. Add a hard zero-cost gate, resource limits, cancellation, queue persistence, and output validation.
4. Verify MP4 codec/container compatibility and actual playback/save on a physical iPhone.
5. Run isolated build, unit, integration, and resource tests. Do not infer success from code being committed.
6. Keep any engine unavailable in the UI until its prerequisites and real readiness checks pass.

## Primary references

- OpenCode model catalogue and free-model semantics: https://opencode.ai/docs/models/
- OpenCode providers and account requirements: https://opencode.ai/docs/providers/
- Wan 2.2 official repository and model variants: https://github.com/Wan-Video/Wan2.2
- Wan 2.2 official licence: https://github.com/Wan-Video/Wan2.2/blob/main/LICENSE.txt
- FLUX.1 official repository and model licences: https://github.com/black-forest-labs/flux
- Piper upstream repository and MIT licence: https://github.com/rhasspy/piper
- Whisper repository and MIT licence: https://github.com/openai/whisper
- FFmpeg licensing guidance: https://ffmpeg.org/legal.html
- Remotion licensing and automation pricing: https://www.remotion.dev/docs/license/pricing
