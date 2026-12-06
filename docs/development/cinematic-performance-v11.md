# Cinematic performance V11

Base 00db6fd33659247c73097dadddcafc6b9427ed17.

Independently licensed source subsets:
- d3-interpolate 3.0.1 ISC, https://github.com/d3/d3-interpolate/blob/6562b85040f7a9b96efe49b54a77eb6fceafa1c1/src/number.js (source blob 837b13db1af21cf58ae619176ead47509a59d143, license b0145150fd35f3e325d7ddec6ed3be68c457975e).
- three.js r180 MIT, https://github.com/mrdoob/three.js/blob/0af9729d0c143a86a1d725d6e2c3ad83301f3f34/src/math/MathUtils.js (source blob e813f506b0127c3608b99e15dd70bafca1f4d50a, license cf781430404b0ae0ba7d8dea3457a3515dd7c9b9).

Original numeric interpolation module and smoothstep function body with added provenance/license notice; existing gl-matrix vector math reused. No full libraries installed or new runtime dependencies. Full license files retained in public/licenses.

Existing local 3D renderer now has three world-space lighting profiles with continuous bounded light direction/intensity, material tint and existing depth fog. Both 2D and 3D actors optionally move the free arm using existing sole-speaker PCM mouth cues; silent frames and prop-contact actions retain their prior poses. Not phoneme analysis or motion capture. Existing local shot effects support vignette and moving light glow before subtitles; existing video/strict exclusion retained, no new surfaces or pixel reads. Existing director adds cues only in storyboard guidance; no extra inference or timing change.

Validation: 5 test groups executed from exact staged test and module blobs in a JavaScript isolate, 30615 assertions including finite coordinates, 363 lighting samples, 1452 shaded material samples, actual prior PCM envelope, exact modified 2D/3D drawing functions, V8 effect path, controlled Canvas operation traces and eight director branch checks. TypeScript annotations removed for execution, unrelated bezier portion of animationTracks omitted because only walk profile is used here. Not a native Node test runner, TypeScript build, browser pixels, full recorder, iPhone or MP4 acceptance. Registered reproducible Node test suite. First attempt exceeded tool-call limit before writing; staged tree then read and tested independently. Exact verified blobs:
- lib/cinematicPerformance.mjs ce9623e09a6b02b1d7ccf0645796a0049a9d461d
- src/zero/vendor/d3-interpolate/number.mjs 9d549ae5278221c8b5f4a476ae64ad1cb8723190
- src/zero/vendor/three/smoothstep.mjs 130f5e8bf7b23587691d452c192ee0cd0ca6f1f5
- lib/proceduralMedia.mjs 1d926df50734b1d26d7ad6757485277a00c9e785
- lib/narrativeActionMotion.ts c16fb3be902319ecdbb8169e7c9ad17a1a1028d4
- lib/narrativeScene3d.ts 87bbe5e6456436fc6fab0458512fcfe7c7165b54
- tests/cinematicPerformance.test.mjs 1579803c7e27e94161c7fcaceb2fe5b5d46b275f
- server/filmDirectorBatch.ts bdc40c3016aed836c9a8128d08eccc8390524eea
- public/licenses/d3-interpolate-ISC.txt b0145150fd35f3e325d7ddec6ed3be68c457975e
- public/licenses/three-MIT.txt cf781430404b0ae0ba7d8dea3457a3515dd7c9b9

No workflow/runner/cache changes; no new model weights, paid calls, service or deployment; total speed and credits not measured. Full OpenMontage/AGPL remains excluded pending studio readiness.
