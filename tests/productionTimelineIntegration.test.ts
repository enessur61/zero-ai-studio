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
