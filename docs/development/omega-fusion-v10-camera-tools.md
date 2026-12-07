# OMEGA FUSION V10 — archive-aware clip tool selection and camera rhythm

Base: `89f1ad99df25f525f1b70a49870d646024c90389`.

## Production integration

- Extract the existing Film Director choice between preferred LTX Audio, permitted archived LTX 2.3 and a preflight-confirmed separate-track path into a typed request-local tool selector. Keep signed archive lookup, pending-job recovery, reference consent, exact input identity and the actual generation adapter unchanged. Required lip-sync does not consider the alternate route. An inaccessible archive, unknown provider failure or cancellation cannot authorize a replacement. A single promise shares the optional metadata check, not inference or authorization. This is deterministic tool routing, not another autonomous LLM agent.
- Apply `Kamerarhythmus: Montage/Hero/Zeitlupe/Anlauf/Auslauf/Einschwingen.` as a unique standalone cue for an explicitly directed local still. Use an integrated, normalized speed curve or bounded spring blend on the camera and authored image focus track. No video, audio, subtitle, scene time, archive signature or actual source frame retiming. No procedural-only scene or strict-clip modification. A competing Kameratempo cue disables the new route. Compile once per scene; existing renderer/effects continue.

## Independent upstream code

HyperFrames, Apache-2.0, revision `f5b57c46a5a8514ab4d3a26066c535a6865afd0e`.

| Upstream source | Original blob | Reused code |
| --- | --- | --- |
| `packages/core/src/parsers/springEase.ts` | `7c0c0e1f1297f2fdb440b2042e897e8ff37752d7` | `clampBounce` and `evaluateSpringEase`, unrelated parser/re-export omitted |
| `packages/core/src/speedRamp.ts` | `c9c7e99afb43a2eee9dcfa7df37bd0681ff8ac80` | `RatePreset`, all nine `SPEED_PRESETS` and derived `SpeedPresetId` |

Retained existing full Apache license `docs/licenses/hyperframes-APACHE-2.0.txt` (blob `ae06b37e1c5116ccfaa615ac25ec1aabf5658d8c`). Upstream excerpt lengths and FNV-1a matched local copies (spring 697/38bc2c85; presets 1669/e913bc10). The normalized integration and selection logic are independently implemented for ZERO. No AGPL, external execution or additional package.

## Verification

Node 22.16.0 with `--experimental-strip-types --test`: 9/9 targeted tests pass, including 18,000 monotonic rate samples, spring bounds, invalid cue handling, archive priority, strict selection, metadata failure/abort and concurrent lookup promise sharing. Strict isolated TypeScript 5.8.3 passes. Integration changes are pinned, source-anchor-checked patches, not a fully built React checkout. Public Hugging Face runtime URLs for LTX 2.3, LTX Audio and Qwen3-TTS could not be retrieved; current free quota and live inference are unverified. No model enabled, GPU request, model download, CI, deployment or new cost. No physical Safari/MP4 acceptance. This does not establish neural character animation.
