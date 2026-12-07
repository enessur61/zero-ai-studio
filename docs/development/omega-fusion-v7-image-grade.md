# OMEGA V7 — local technical image grading

Independent upstream: [HyperFrames revision](https://github.com/heygen-com/hyperframes/tree/f5b57c46a5a8514ab4d3a26066c535a6865afd0e), Apache-2.0, existing license docs/licenses/hyperframes-APACHE-2.0.txt (blob ae06b37e1c5116ccfaa615ac25ec1aabf5658d8c).

| Original path | Upstream blob | Adaptation |
|---|---|---|
| packages/core/src/mediaGradeAnalyzer.ts | ab0d7815a2931debae70cd6b2bdec1b966806ff8 | Pure types, clamp/round and statsToAdjust rules; no subprocess or FFmpeg |
| packages/core/src/colorGradingCurves.ts | cbf322fb90d56471c5504b6a0d6ca22825a82802 | Complete module; import replaced by original constant |
| packages/parsers/src/colorGradingContract.ts | 16526990359f00c0121d0ff6eeaa7873b70f5d15 | Exact COLOR_GRADING_MAX_CURVE_POINTS = 16 |

ZERO integration: lib/technicalImageGrade.ts measures bounded display RGB luma proxy, selects modest exposure OR contrast and applies original monotonic color curve as 256-entry LUT to opaque pixels. Not calibrated HDR, no camera metadata, not neural enhancement; no hue calibration. No new dependencies. Existing local image processing and archive flow retained. Exact commands (e.g. "Bild technisch korrigieren") route to selected image editing on submit; not open-ended autonomous agent execution. No new external provider access.

Validation: 6/6 Node 22.16 targeted tests, isolated strict TypeScript 5.8.3. Tested pure code and Canvas mock with real byte arrays, not physical Safari. Existing app integration reviewed by exact anchors, full CI/build and real film acceptance pending.
