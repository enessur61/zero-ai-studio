# ZERO – Pre-acceptance risk register

**Status:** engineering review before final acceptance; no item below is claimed as physically tested.  
**Constraints:** free-only, no paid API/fallback, no cloud GPU, iPhone-first, maximum video duration 1,200 seconds.

## Known failure risks and required checks

| Priority | Area | Likely failure | Current mitigation / evidence | Required acceptance check |
|---|---|---|---|---|
| P0 | iPhone MP4 export | Safari may not expose an MP4-capable MediaRecorder for the installed iOS version | ZERO probes supported MIME types and refuses to relabel WebM as MP4 | Record a 5-second MP4 on the target iPhone; inspect MIME, codec, duration and playback |
| P0 | 10–20 minute export | MediaRecorder chunks are retained in a JavaScript array and combined into one Blob; memory pressure or tab suspension can terminate export | Long iPhone exports reduce canvas resolution to 720p and bitrate; scene decoders are released progressively | Run 75–90 sec, 10 min and 20 min exports on the physical iPhone; monitor memory, foreground/background behavior and final Blob size |
| P0 | Device suspension | iOS may throttle/suspend timers, canvas rendering or media capture when Safari is backgrounded or the screen locks | Export reports early stop instead of silently accepting incomplete frame counts | Keep Safari foregrounded and screen awake for the full run; separately test interruption and verify clear failure/recovery |
| P0 | Genuine generative video | Wan GPU worker is deliberately disabled by product policy; the old worker is not an available no-cost iPhone path | `isWanGpuAllowed()` always returns false; UI discloses local motion graphics rather than promising AI footage | Do not mark prompt-to-video ready until an approved user-owned local GPU execution target exists and is tested |
| P1 | Procedural motion | Canvas API, gradient or text rendering may differ across Safari versions | New deterministic offline motion renderer has pure helper tests and no external assets | Run browser rendering test on Safari; inspect portrait/landscape, long titles, German umlauts and scene transitions |
| P1 | Video timing | Slow frame drawing can miss the 24 fps schedule; the exporter may finish after the requested wall-clock time or hit watchdog | Absolute frame pacing and exact rendered-frame count guard | Compare requested duration, decoded duration and frame count for representative exports |
| P1 | Audio decode/mix | Unsupported or corrupt audio, large voiceover files, suspended AudioContext or CORS can abort rendering | Audio decode errors are explicit; audio context is closed on failure | Test no audio, music only, voiceover only, mixed audio, unsupported file and long audio |
| P1 | OpenCode free models | Temporary free offers can expire, be region-limited, disabled, rate-limited or removed | Live catalogue discovery and exact zero-price metadata gate; selected model is rechecked before request | Verify actual current catalogue and successful request; test absent model, non-zero price, disabled model, timeout and 429 |
| P1 | OpenCode model categories | `/api/model?types=chat` is a chat-model catalogue, not a universal image/video/audio model catalogue | ZERO does not infer that a chat model can generate media | Integrate image/audio/video models through their own documented capabilities and independent zero-cost gates |
| P1 | OpenCode execution | Text generation endpoint is not proof that arbitrary terminal tools, shell commands or media rendering are wired into ZERO | Current integration is text orchestration only | Before adding agent execution, implement least-privilege tool allowlists, workspace sandboxing, command timeout, output limits and audit trail |
| P1 | Piper TTS | Worker is opt-in; enabling it is an operator cost attestation, not a guarantee of zero hosting cost. Piper engine is GPL-3.0-or-later | Default-deny flags and no paid TTS fallback; voice model card is retained | Verify hosting cost, exact model/voice licence, worker health, idempotency, audio duration and iPhone playback |
| P1 | Persistent assets | Browser storage quota, Safari eviction or object URL lifetime may break project restoration | IndexedDB/object URL recovery code exists | Upload assets, close/reopen Safari, restore project and play every saved asset |
| P1 | Scene count/duration | The renderer supports a maximum of 30 scenes and 1,200 seconds; per-scene normalization can change individual durations | Shared hard duration limits and pre-export guard | Test empty scenes, 30 scenes, 31 scenes, exact 1,200 seconds and 1,201 seconds |
| P2 | Build/type safety | A commit does not prove TypeScript or Vite build success | Test command includes the new procedural helper test | Run lint, full unit/integration suite and production build in an allowed environment; no GitHub Actions under current instruction |
| P2 | FFmpeg/Remotion | Neither is currently a guaranteed free, integrated render backend in the runtime image | Browser MediaRecorder compositor remains the active export path; Remotion automation pricing is not compatible with strict zero-cost core | Do not show FFmpeg/Remotion as available until binaries, licences, resource use and real end-to-end rendering are verified |

## Newly added in this revision

- `lib/proceduralMotion.ts`: deterministic, offline Canvas motion graphics with eight context-aware themes (space, nature, city, technology, science, finance, mystery and cinematic), animated scene motifs, particles and scene metadata. It uses no remote API, paid asset, model download or GPU.
- `lib/localVideoCompositor.ts`: uses those motion graphics when a scene has neither a usable video clip nor a usable image; scene titles and image/video prompts guide theme selection. Existing user media still takes precedence.
- `tests/proceduralMotion.test.ts`: tests deterministic palette/particle helpers and invalid progress handling.
- `package.json`: runs the procedural helper test as part of the main `npm test` sequence.
- Video Studio copy now explains that this fallback is animated motion graphics, not photorealistic AI video.

## Acceptance rule

ZERO is not 100% accepted until the production build and automated tests pass, and the actual target iPhone completes a 75–90 second portrait MP4, a 10-minute MP4, and a 20-minute MP4 with audio/subtitles and successful save/playback. All unavailable features must remain visibly unavailable; no paid or cloud-GPU fallback may be activated.
