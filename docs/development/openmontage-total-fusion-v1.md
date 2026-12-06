# OpenMontage TOTAL FUSION MAX — first independently licensed production block

Base 078c3855e2c2c58263e63cfdae2639f4f4fcc9df. The explicit user decision on 2026-12-06 lifts the previous studio-completion gate for compatible independent reuse, but forbids AGPL source incorporation. Updated AGENTS.md and ZERO_MASTER_PLAN.md with the overriding decision. No relaxation of existing billing, model, privacy, archive, deployment or device-acceptance rules.

## Provenance and licensing

OpenMontage revision ba0f204eabf9e9e7ecbc7ad2f14a0c4988e39745, remotion-composer/package.json blob 73cde0336db0e8c93792241562789cb14d2759f2 identifies d3-geo and world-atlas, among other dependencies. These were technology discovery only. No OpenMontage AGPL pipeline, source, skill or converted data copied. The following original independent upstream components are used by the actual local renderer:

- d3-geo v3.1.1, d3/d3-geo at 8c53a90ae70c94bace73ecb02f2c792c649c86ba; original src/interpolate.js b19fbbaa4e5c0339c0274cf8aedc31c54617eb3c, src/math.js ace500ffc6e1d8a1a5ef13bea31dd401d30ae5e0. Complete license notice ISC (plus upstream GeographicLib notice) blob 7286c0248ce2873e9c67729ef5b9d973a7294ed7 under public/licenses. Original functions retained with provenance/license header and only import extension changed to .mjs.
- d3-array v3.2.4, d3/d3-array at 94d4541626ae3ac6c847e3d4c6e31aca1a8879b4; original src/ticks.js blob 5868d8d20b312bd901fd3bc595d2ea9afdae2a37, full ISC license 3594fffaf63c7a0dddc35ff82b781e224230bea1. Original source retained with provenance/license header.
- Natural Earth vector v5.1.2, nvkelso/natural-earth-vector at f1890d9f152c896d250a77557a5751a93d494776, exact original geojson/ne_110m_land.geojson blob 04811d72fff2701ec67587e30ad8942675b511e3, 138160 bytes, 127 polygons, 5143 coordinate pairs. Renamed to .json for module import; identical bytes. Original public-domain declaration and complete notice blob 9dfbc3d55a4ab1dd758c253b2ee339888f632889. This is the independent original geographic data, not a copied world-atlas package or OpenMontage implementation. Not navigation-grade; no country borders or road network. No added npm dependency, lockfile change, service, inference or model weight. CMU movement data not incorporated because compatible redistribution/asset terms have not been established for ZERO; no claim of motion-capture or neural inference.

## Actual independent feature integration

New explicit ZERO DATENFILM header, optional Titel, Format (9:16 or 16:9), Auflösung (720p or 1080p), and one or more Kartenroute / Balkendiagramm lines. Every graphic accepts 2–8 labeled coordinates/values; optional exact Erzähler line directly after each graphic. Uses existing duration control (20–1200s) and allocates integer scene lengths, at least 5 seconds each, up to 30 scenes. The separate grammar prevents data and narration from altering export constraints or inventing speech. Invalid numbers, coordinate ranges, repeated labels, near-antipodal or coincident adjacent places and routes with ambiguous extreme unwrapping fail closed. No inferred coordinates or factual values. Sample is clearly marked as example data.

Existing Film Director has a one-click template (explicitly replaces draft and switches to local storyboard, no voice, no reference uploads; disabled during an active production/pause). New data-film inputs with conflicting full-clip or external draft mode fail before provider preflight, and silent data-films select no voice, even if AUTO voice was configured. Narrated data-films use only the existing authorized voice route and its existing readiness gates. Server independently refuses incompatible production mode; offline resolver also prevents external draft call. Existing production specification resolver isolates structured data and exact selected duration/format/resolution from natural-language export heuristics. Existing offline draft creates actual FilmScene records with exact authored narrator and no invented character, image or sound. Existing project persistence/export pipeline, media protections, full-clip path, native recorder and MP4 recovery are unchanged.

Canonical graphic cues go through existing saved videoPrompt, localVideoCompositor's drawCoverFrame (only no image/clip), proceduralMotion and existing scene layer/camera path. Canvas draws actual geographic land, bounded great-circle animated route with antimeridian unwrapping, labels and data attribution, or numeric signed horizontal bars with zero baseline, original d3 ticks and exact values. Uses fixed local projection and bounded six-entry geometry cache; Path2D caches land geometry where supported, otherwise direct Canvas paths. Animation reaches full extent at 80% of scene runtime. Both 9:16 and 16:9. Not a real-time mapping or fact service. Existing authored video/still media is not overridden. Existing storyboard image warnings can still appear because these are deliberately not KI-Bilder. No new provider, renderer service or separate video engine.

Example:
```
ZERO DATENFILM
Titel: Reise und Beispieldaten
Format: 9:16
Auflösung: 1080p
Kartenroute: Stuttgart@48.78,9.18 | Berlin@52.52,13.405
Balkendiagramm: Januar=12 | Februar=18 | März=15
Erzähler: Diese drei Zahlen sind Beispieldaten.
```

## Verification and limits

- Read actual staged blobs and executed complete new JS parser, renderer, original d3 modules and 127 real land polygons in JavaScript isolate. Executed all five new test definitions from tests/dataFilm.test.mjs using controlled Canvas and assert callbacks, actual data-film branches of offline draft/specification/procedural renderer and existing style code with TypeScript-only annotations/non-null assertion removed. Initial harness invocation failed before tests on a TS non-null assertion; corrected harness, 5/5 groups and 6337 assertions passed. Actual exact data and numeric computations, not a native Node test suite, browser render or full app build.
- Additional 7622 isolate assertions: exact new Film Director preflight/voice-choice and server mode guard with controlled callbacks; actual Path2D cache branch with test stand-in and real Natural Earth geometry, 10 render invocations across two formats for a Pacific/dateline route, two compiled paths/5530 finite land points, no extra compile within a format. Static verification of existing strict/useVoice/provider gating and unchanged compositor and scene persistence contracts. This is not a native browser Path2D or pixel/codec test. Total 13959 assertions, with most numeric coordinate checks, not 13959 independent tests.
- New test registered in existing npm test script and existing task registry. Full application typecheck/build, native module import/bundle, physical Safari/browser export and complete data-film MP4 acceptance were not run in this limited connector execution. No new film, no synthetic claim about quality or current free inference, no measured throughput or credit reduction. Prior real-episode checkpoint and 12.5/80s coverage remain intact. High-quality German neural voice, real generated character movement, lip-sync and current free model availability are still unresolved. Next independent vertical reuse priorities: actual animation/motion source license qualification, stronger cut/voice/subtitle tools and other OpenMontage-style pipelines, without AGPL or paid dependencies; current provider readiness and physical acceptance stay gated.

All five workflow blobs unchanged, no open candidate PR, all three current Render services Free, autoDeploy=no, previews off, other branches. No new servers, databases, Actions, deploy, paid calls, trials, model-weight download or inference. New code and map data licensed for local execution without per-render fees. Cannot promise permanent third-party service availability.

Verified staged source/asset/test blobs:
- AGENTS.md 969da2fcd73175301954f560e84392a0d2e0a624
- ZERO_MASTER_PLAN.md 37e9aed7723bfcebe29534351cd75983113c9692
- components/FilmDirectorView.tsx 75efa8fb3ee32be24b8b84d88a56fa45f104fa77
- lib/dataFilm.d.mts 09d505ef8bf608fce1067c4e213d44b338c72385
- lib/dataFilm.mjs ce3e9230b41e1ca4069101c320fa0d05e61ee21c
- lib/dataFilmGraphics.d.mts 9f4805a2cdfeac322ab312d9f6cb16d2fdef068e
- lib/dataFilmGraphics.mjs 0d8a704570eab3573aecefd1662b024db3dd108a
- lib/proceduralMotion.ts 628e770087740cda0ce63e024120090690d1f471
- lib/productionSpecification.ts 2534455c986b250b20ae16762e69a666b1dcf7f0
- package.json e8e29cdaeedc7758169c966212c458741fd4d8d7
- public/licenses/d3-array-ISC.txt 3594fffaf63c7a0dddc35ff82b781e224230bea1
- public/licenses/d3-geo-ISC.txt 7286c0248ce2873e9c67729ef5b9d973a7294ed7
- public/licenses/natural-earth-NOTICE.md 9dfbc3d55a4ab1dd758c253b2ee339888f632889
- server.ts a7f9e4746d5899d4dfbb0b7be6eb925ff773c540
- server/offlineFilmDraft.ts 11a7f5d4950f371ff7ff7a0e5088aad85ecc6e58
- src/zero/vendor/d3-array/ticks.mjs e05c7472c5980c98cc28ca346cbea22710fe1d81
- src/zero/vendor/d3-geo/interpolate.mjs 9630c56a4a6f08d116c3b3a7aed9538bf2e6df34
- src/zero/vendor/d3-geo/math.mjs 01020e3a8abb27518b3090042af720c00dbaa475
- src/zero/vendor/natural-earth/land-110m.json 04811d72fff2701ec67587e30ad8942675b511e3
- tests/dataFilm.test.mjs e5ca61b87ec0e452c05d8e7916f2d253dc7ea43c
- tools/development/tasks.json bf04fa79e1ae8d1fb92e91729a9b5762b8180fbd
