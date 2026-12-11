import assert from 'node:assert/strict';
import { test } from 'node:test';
import { affectedProductionNodes, compileProductionGraph, previewSceneTextImpact } from '../lib/productionGraph.ts';
const scene = (id: string, durationSec = 10) => ({ id, title: id, durationSec });

test('compiler preserves scene order and produces a deterministic dependency-ordered graph', () => {
  const scenes = [scene('a'), scene('b', 8)];
  const plan = compileProductionGraph(scenes, 'full-clips');
  assert.deepEqual(plan, compileProductionGraph(scenes, 'full-clips'));
  assert.equal(plan.durationSec, 18);
  const seen = new Set<string>();
  for (const node of plan.nodes) {
    assert.ok(!seen.has(node.id));
    assert.ok(node.dependsOn.every(id => seen.has(id)));
    seen.add(node.id);
  }
  assert.deepEqual(plan.nodes.find(n => n.id === 'scene:visual:b')?.dependsOn, ['timing', 'scene:image:b', 'scene:visual:a']);
});
test('accepts 120 full clips of ten seconds and rejects exceeding limits', () => {
  assert.equal(compileProductionGraph(Array.from({ length: 120 }, (_, i) => scene(String(i))), 'full-clips').durationSec, 1200);
  assert.throws(() => compileProductionGraph(Array.from({ length: 121 }, (_, i) => scene(String(i), 1)), 'full-clips'), /120 Szenen/);
  assert.throws(() => compileProductionGraph([scene('a', 10.1)], 'full-clips'), /10 Sekunden/);
  assert.throws(() => compileProductionGraph([scene('a', 1201)], 'storyboard'), /20-Minuten-Limit/);
  assert.equal(compileProductionGraph([scene('a', 1200)], 'archive-cut').durationSec, 1200);
});
test('rejects invalid scene identities and durations before production', () => {
  for (const scenes of [[], [scene('')], [scene('a'), scene('a')], [scene('a', 0)], [scene('a', Infinity)], [scene('a', NaN)]]) {
    assert.throws(() => compileProductionGraph(scenes, 'full-clips'));
  }
});
test('a changed image affects only the dependent full-clip chain and export', () => {
  const plan = compileProductionGraph([scene('a'), scene('b'), scene('c')], 'full-clips');
  assert.deepEqual(affectedProductionNodes(plan, ['scene:image:b']), ['scene:image:b', 'scene:visual:b', 'scene:visual:c', 'export']);
  assert.deepEqual(affectedProductionNodes(plan, ['scene:image:b', 'scene:image:b']), affectedProductionNodes(plan, ['scene:image:b']));
  assert.deepEqual(affectedProductionNodes(plan, []), []);
  assert.throws(() => affectedProductionNodes(plan, ['unknown']), /Unbekannter/);
});
test('archive-cut and storyboard do not assume generative endframe continuity', () => {
  for (const mode of ['archive-cut', 'storyboard'] as const) {
    const plan = compileProductionGraph([scene('a'), scene('b')], mode);
    assert.deepEqual(affectedProductionNodes(plan, ['scene:image:a']), ['scene:image:a', 'scene:visual:a', 'export']);
  }
});
test('voice changes conservatively review global timing without invalidating unrelated voice assets', () => {
  const plan = compileProductionGraph([scene('a'), scene('b')], 'full-clips');
  assert.deepEqual(affectedProductionNodes(plan, ['scene:voice:b']), ['scene:voice:b', 'timing', 'scene:visual:a', 'scene:visual:b', 'mix', 'export']);
});

test('rejects unknown runtime modes and malformed scene entries', () => {
  assert.throws(() => compileProductionGraph([scene('a')], 'invalid' as never), /Unbekannter Produktionsmodus/);
  assert.throws(() => compileProductionGraph([null as never], 'full-clips'), /Szenen-IDs/);
  assert.throws(() => compileProductionGraph(Array(1).fill(undefined), 'full-clips'), /Szenen-IDs/);
});

test('editor text preview does not invalidate unrelated voice assets or request media', () => {
  const scenes = [scene('a'), scene('b'), scene('c')];
  const before = JSON.stringify(scenes);
  assert.deepEqual(previewSceneTextImpact(scenes, 'full-clips', 'b', 'dialogueText', 'old', 'new').map(n => n.id),
    ['scene:voice:b', 'timing', 'scene:visual:a', 'scene:visual:b', 'scene:visual:c', 'mix', 'export']);
  assert.deepEqual(previewSceneTextImpact(scenes, 'storyboard', 'b', 'subtitleText', 'old', 'new').map(n => n.id), ['scene:visual:b', 'export']);
  assert.deepEqual(previewSceneTextImpact(scenes, 'full-clips', 'b', 'narrationText', 'same', 'same'), []);
  assert.throws(() => previewSceneTextImpact(scenes, 'full-clips', 'missing', 'dialogueText', 'old', 'new'), /Unbekannte Szene/);
  assert.equal(JSON.stringify(scenes), before);
  assert.throws(() => compileProductionGraph(Array(1), 'storyboard'), /Szenen-IDs/);
});
