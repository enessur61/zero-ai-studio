# Optional own-server CPU MP4 conversion

Native H.264/AAC MediaRecorder remains preferred. No external provider or paid fallback is introduced. If explicit native recorder choices fail, the user may explicitly permit temporary WebM transfer to their own authenticated ZERO server. Without that approval and confirmed readiness, the existing local AVC/Opus-to-AAC path and generic MP4 fallback remain available. The server must explicitly enable `ZERO_CPU_MP4_EXPORT=1` and have working FFmpeg/FFprobe with libx264 and AAC-LC. The Docker runtime includes FFmpeg; other installations must already provide it. The option remains disabled by default, including in production. No change to the native 20-minute limit.

The optional CPU path has a separate 120-second / 32-MiB input cap, single conversion slot per process, one video encoding thread and a 180-second encoder timeout. It requires a same-origin authenticated request. Inputs and outputs are temporarily staged and cleaned up, not added to project assets. The output must pass ZERO's actual MP4 track, timing and browser decoder gates. Audio playback is not claimed verified. Never enable on a host without a confirmed free CPU and transfer budget.

Manual acceptance tests require the real recorded PROJECT ZERO pilot WebM (not a generated fixture) and FFmpeg/FFprobe. The CPU conversion and HTTP integration scripts in tests accept a source WebM and output MP4 path. The existing localPilotMp4 integration checks the resulting pilot. These media-dependent tests are not part of automated CI.

## Free-runtime capture profile

Explicit native AVC/AAC is attempted first. After those choices fail, an explicitly approved and available own-server fallback precedes local Opus remux and ambiguous generic MP4 hints, as the browser can disclose incompatible VP9 only after recorder.start(). With no approved or available CPU fallback, the local AVC/Opus and generic/native MP4 choices remain available.

For audio-bearing native MP4 recordings with the existing local decoder capability, ZERO checks the completed sample layout rather than trusting a preliminary MIME hint. Valid AAC-LC bytes stay unchanged; only fully mapped Opus with a consistent dOps configuration enters the local AAC conversion. The output must still satisfy the strict AVC/AAC-LC, timeline and browser-decoder checks. Ambiguous audio/video tracks are rejected. This does not enable any new runtime or server fallback.

Only this optional CPU capture uses 720p and prefers VP8/Opus, with VP9 as a fallback. The capture track is recreated before recorder.start(); normal native 1080p and existing long-film profiles remain unchanged. The local real-pilot acceptance script supports an explicit --720p argument while retaining its default 1080p assertions.

Render documents FFmpeg in its native runtime; switching the existing Node.js service to Docker is not required merely to obtain FFmpeg. The server readiness check still requires both usable FFmpeg encoders and FFprobe, and deployment, the free CPU budget, the encoder timeout and bandwidth must be verified before enabling the route. Free runtime quotas and live availability are not guaranteed by local tests.
