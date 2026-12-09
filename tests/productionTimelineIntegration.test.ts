import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileProductionGraph } from '../lib/productionGraph.ts';
import { prepareVoiceSceneTiming, planVoiceSceneDurations } from '../lib/voiceScenePlanning.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from '../lib/videoFramePlan.ts';
import { LTX_SCENE_MAX_SECONDS, MAX_VOICE_PLAYBACK_RATE } from '../src/zero/core/mediaContracts.ts';
const scene = (id: string, durationSec: number, audioDataUrl?: string) => ({ id, title: id, durationSec, audioDataUrl });
test('one-second LTX cutaways retain the authored 80-second timeline during speech preparation', async () => {
  const input = [scene('cutaway', 1), scene('line', 9, 'voice'), ...Array.from({ length: 7 }, (_, i) => scene('shot-' + i, 10))];
  const prepared = await prepareVoiceSceneTiming(input, async () => 8, undefined, LTX_SCENE_MAX_SECONDS);
  assert.deepEqual(prepared.scenes, input);
  assert.equal(compileProductionGraph(prepared.scenes, 'full-clips').durationSec, 80);
  assert.equal(createVideoFramePlan(prepared.scenes.map(s => s.durationSec), VIDEO_EXPORT_FPS).reduce((n, s) => n + s.frameCount, 0), 1920);
});
test('a single one-second strict clip remains valid, including at the existing speed limit', async () => {
  const input = [scene('short', 1, 'voice')];
  const prepared = await prepareVoiceSceneTiming(input, async () => MAX_VOICE_PLAYBACK_RATE, undefined, LTX_SCENE_MAX_SECONDS);
  assert.equal(prepared.scenes[0].durationSec, 1);
  assert.ok(!prepared.warnings.some(w => w.includes('Kürzung')));
});
test('strict timing keeps the total and the original minimum for ordinary longer scenes', async () => {
  const input = [scene('cut', 1), scene('voice', 8, 'take'), scene('room', 10)];
  const prepared = await prepareVoiceSceneTiming(input, async () => 9.5, undefined, LTX_SCENE_MAX_SECONDS);
  assert.deepEqual(prepared.scenes.map(s => s.durationSec), [1, 10, 8]);
  assert.deepEqual(input.map(s => s.durationSec), [1, 8, 10]);
  assert.equal(planVoiceSceneDurations([scene('legacy', 1)], new Map()).scenes[0].durationSec, 2);
});
test('compiler rejects scenes the actual export would omit, including a later fractional cut', () => {
  for (const mode of ['full-clips', 'archive-cut', 'storyboard'] as const) {
    assert.throws(() => compileProductionGraph([scene('missing', 0.01), scene('next', 1)], mode), /missing.*kein Videobild/);
    assert.throws(() => compileProductionGraph([scene('first', 1), scene('missing', 0.01)], mode), /missing.*kein Videobild/);
    assert.doesNotThrow(() => compileProductionGraph([scene('a', 0.1), scene('b', 0.1)], mode));
  }
});
test('24-fps frame boundaries remain cumulative at the 20-minute limit', () => {
  const input = Array.from({ length: 120 }, (_, i) => scene(String(i), 10));
  assert.equal(compileProductionGraph(input, 'full-clips').durationSec, 1200);
  const frames = createVideoFramePlan(input.map(s => s.durationSec), VIDEO_EXPORT_FPS);
  assert.equal(frames.reduce((n, s) => n + s.frameCount, 0), 28800);
  assert.ok(frames.every(s => s.frameCount === 240));
});

test('fractional 80-second cut with fitting speech retains authored durations and every output frame', async () => {
  const durations = [8.6, 8.6, 8.6, 8.6, 8.6, 9.3, 9.3, 9.3, 9.1];
  const input = durations.map((duration, i) => scene('shot-' + i, duration, 'take-' + i));
  const prepared = await prepareVoiceSceneTiming(input, async () => 6, undefined, LTX_SCENE_MAX_SECONDS);
  assert.deepEqual(prepared.scenes, input);
  assert.equal(createVideoFramePlan(prepared.scenes.map(s => s.durationSec), VIDEO_EXPORT_FPS).reduce((n, s) => n + s.frameCount, 0), 1920);
});

test('fractional dialogue reallocation uses output frames instead of rounding every scene to a whole second', async () => {
  const input = [scene('a', 8.25, 'a'), scene('b', 9.25, 'b'), scene('cutaway', 2.5)];
  const prepared = await prepareVoiceSceneTiming(input, async url => url === 'a' ? 9.5 : 6, undefined, LTX_SCENE_MAX_SECONDS);
  assert.deepEqual(prepared.scenes.map(s => s.durationSec), [9.5, 8, 2.5]);
  assert.equal(createVideoFramePlan(prepared.scenes.map(s => s.durationSec), VIDEO_EXPORT_FPS).reduce((n, s) => n + s.frameCount, 0), 480);
  assert.deepEqual(input.map(s => s.durationSec), [8.25, 9.25, 2.5]);
});

test('fractional excess over the clip or episode limit fails before audio decoding', async () => {
  let calls = 0;
  const measure = async () => { calls++; return 1; };
  await assert.rejects(prepareVoiceSceneTiming([scene('over', 10.01, 'take')], measure, undefined, 10), RangeError);
  await assert.rejects(prepareVoiceSceneTiming([scene('over', 1200.01, 'take')], measure), RangeError);
  assert.equal(calls, 0);
});


test('off-grid redistribution preserves the episode frame budget and unmeasured voice coverage', async () => {
  const input = [scene('a', 8.21, 'a'), scene('b', 9.22, 'b'), scene('unknown', 2.53, 'unknown')];
  const original = createVideoFramePlan(input.map(s => s.durationSec), VIDEO_EXPORT_FPS);
  const prepared = await prepareVoiceSceneTiming(input, async url => url === 'a' ? 9.5 : url === 'b' ? 6 : NaN, undefined, LTX_SCENE_MAX_SECONDS);
  const frames = createVideoFramePlan(prepared.scenes.map(s => s.durationSec), VIDEO_EXPORT_FPS);
  assert.equal(frames[0].frameCount, 228);
  assert.equal(frames[2].frameCount, original[2].frameCount);
  assert.equal(frames.reduce((sum, s) => sum + s.frameCount, 0), original.reduce((sum, s) => sum + s.frameCount, 0));
  assert.ok(Math.abs(prepared.scenes.reduce((sum, s) => sum + s.durationSec, 0) - 19.96) < 1e-9);
  assert.ok(prepared.scenes.every(s => s.durationSec >= 1 && s.durationSec <= 10));
});
