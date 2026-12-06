# Final real-production acceptance: existing 80-second episode checkpoint

Read-only audit on 2026-12-06, candidate base e24919ee398293eb2bc3ed5d21bce5b0db575d12. No product source changes, no model-weight download, no new generation, no film rerender, no new workflow or deployment.

## Verified historical real media

GitHub run https://github.com/enessur61/zero-ai-studio/actions/runs/47371469656 (head 484fc0c35400ca46de9a7cf6fcabc3f87e709b93, job 145175175598, completed with failure on 2026-12-04) reports REUSED_REAL_LTX_CLIP s01 planned duration 2.5 seconds, REAL_EPISODE_SHOT_OK s02 measured duration 10.041667 seconds, model ltx23, and REAL_EPISODE_PROGRESS shots 2/9, completedSec 12.5/80. s03 voice and mix saved before provider abort; exact cause unconfirmed. Previous run 47370715936 job 145172551773 records REUSED_REAL_QWEN_VOICE s01 and failed LTX call. These are historical production results, not current provider availability, nor proof of lip synchronization. No job resubmitted.

Artifact https://github.com/enessur61/zero-ai-studio/actions/runs/47371469656/artifacts/15858808615 (zero-episode-80-checkpoint, 3,841,214 bytes, expires 2026-12-11 16:05:43 UTC) downloaded via authorized connector into this conversation. ZIP SHA-256 verified against GitHub metadata: 94eeb176116d4284b0432cd7db7c8a818c0a2400be810202f0cfea2584fe947c. The user can save the unchanged ZIP supplied in the conversation; do not assume permanent retention in chat or extend GitHub retention. Binary media deliberately not committed to source repository. Earlier smaller checkpoint 15857244757 also exists (369,263 bytes, expires 2026-12-11 16:00:24 UTC).

Manifest episodeId zero-die-nachricht-80-v2, planHash 231dd9b54676309c2dcd1c891c273af77563dfc10c93b10f052bc21311b0eebd. All 9/9 listed media files verified by byte size and SHA-256; 10 total ZIP entries including manifest.json. Native ffprobe/ffmpeg -xerror full decode passed for all nine. Existing s02 raw and clip identical SHA-256 6bdeab4226b38da3df407cb4b4d1e3d03eb96126446e3eba811e6c9054d06657. Two distinct clips:

| Shot | Original bytes | Container duration (sec) | Resolution | Codecs | Distinct decoded frame hashes |
|---|---:|---:|---|---|---:|
| s01 | 589708 | 2.708345 | 512x896 | H.264/AAC | 65/65 |
| s02 | 571671 | 10.041667 | 512x768 | H.264/AAC | 241/241 |

Planned timeline coverage remains 12.5/80 seconds, not the sum of container durations. Nonidentical frame hashes establish changing pixel data, not satisfactory motion or visual continuity. Three mono 24 kHz PCM voice files decode correctly, durations 3.176875 / 7.096875 / 6.696875 seconds, mean volumes -18.5 / -19.0 / -17.2 dBFS, one saturated sample in each and no consecutive saturation. Three existing 44.1 kHz PCM mix files also decode. No human listening, language/phoneme or audiovisual alignment acceptance, no proof of full episode export or current neural model access. Do not equate clip AAC with confirmed German narration or synchronized lips.

## Current gates and next action

No local ONNX/safetensors files over 1 MiB found in scoped paths /mnt/data, /tmp, /root/.cache and /home/oai/share. DNS lookup of huggingface.co returned no address. Public Qwen, LTX 2.3 and LTX Audio runtime URLs and public Piper health unavailable via web tool; authenticated worker cache evidence absent. Read-only Render request-log queries for existing Piper and preview voice endpoints since 2026-12-01 yielded no matching records. No assertion that services are offline, quota exhausted or models permanently unavailable. No evidence that a code modification can resolve this external access constraint; no new speculative code, redundant regression tests, or diagnostic films. Actual next prerequisite is access to a verified existing cached model or currently eligible free provider and separately authorized production acceptance of the existing candidate. Resume only missing media against the exact saved manifest, never regenerate the two accepted checkpoint clips by default. Seven of nine planned shots and 67.5 planned seconds remain, including s03 for which voice/mix are already saved. Full app build and native iPhone MP4 acceptance still open. Full OpenMontage/AGPL remains gated.

All five workflow blobs unchanged, no open candidate PR, three existing Render services free, autoDeploy=no, previews off, other branches. No extra costs, trial, servers, database, Actions, inference, model weights, deployments or measured credit/speed claim.
