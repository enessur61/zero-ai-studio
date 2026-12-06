import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileProductionGraph, resolveProductionVisuals } from '../lib/productionGraph.ts';
import { prepareFullSceneClips, findCompleteArchivedClip } from '../lib/fullSceneClips.ts';
import { productionArchiveId } from '../lib/productionSignature.ts';
import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';
import { prepareDirectorTimeline } from '../server/filmDirectorProduction.ts';

const scenes = Array.from({ length: 8 }, (_, i) => ({ id: 's' + (i + 1), title: 'Scene ' + (i + 1), durationSec: 10 }));
const blob = new Blob(['transport fixture'], { type: 'video/mp4' });
const projectId = 'project';
const signature = 'a'.repeat(64);
const urlFor = async (id: string) => `/api/projects/${projectId}/videos/${await productionArchiveId(projectId, id, signature)}`;

test('executive runs the scene, video, reviewer and compose paths together, resuming only missing work', async () => {
  const draft = await generateDirectorDraftInBatches(8, 80, 10, async batch => ({
    title: 'Film', logline: 'Prämisse', concept: 'Filmstil', story: 'Handlung', screenplay: '',
    scenes: Array.from({ length: batch.count }, (_, i) => ({ title: 'Scene ' + (batch.start + i), location: 'Ort', timeOfDay: 'Nacht', durationSec: 10, narrationText: 'Text', imagePrompt: 'Flur', videoPrompt: 'Move' })),
  }));
  const plan = draft.scenes.map((scene, i) => ({ ...scene, id: scenes[i].id, productionSignature: signature }));
  const graph = compileProductionGraph(plan, 'full-clips');
  const saved = new Map<string, string>();
  const requested: string[] = [], reviewed: string[] = [];
  let interrupt = true;
  const services = {
    findArchived: async (scene: typeof plan[number], signal?: AbortSignal, previous?: ReadonlyMap<string, string>) => {
      assert.deepEqual([...previous!.keys()], plan.slice(0, Number(scene.id.slice(1)) - 1).map(s => s.id));
      const assets = [...saved].map(([sceneId, url]) => ({ id: url.split('/').at(-1)!, projectId, sceneId, productionSignature: signature }));
      return findCompleteArchivedClip(projectId, scene, assets, signal, async url => { reviewed.push(url); return 10; });
    },
    generate: async (scene: typeof plan[number], duration: number) => {
      requested.push(scene.id); assert.equal(duration, 10);
      if (interrupt && scene.id === 's4') throw Error('quota');
      return blob;
    },
    measure: async () => 10,
    archive: async (scene: typeof plan[number]) => { const url = await urlFor(scene.id); saved.set(scene.id, url); return url; },
  };
  await assert.rejects(prepareFullSceneClips(plan, services), /quota/);
  assert.deepEqual([...saved.keys()], ['s1', 's2', 's3']);
  interrupt = false;
  const reports: Array<{ reused: number; newlyArchived: number }> = [];
  const result = await prepareFullSceneClips(plan, services, (_n, _total, counts) => reports.push(counts));
  assert.deepEqual(requested, ['s1','s2','s3','s4','s4','s5','s6','s7','s8']);
  assert.equal(reviewed.length, 3);
  assert.deepEqual(reports.at(-1), { reused: 3, newlyArchived: 5 });
  const composed = resolveProductionVisuals(graph, projectId, result);
  assert.equal(composed.localCount, 0);
  assert.deepEqual([...composed.clips.keys()], plan.map(s => s.id));
  assert.deepEqual([...composed.clips.values()], [...saved.values()]);
  await prepareFullSceneClips(plan, services);
  assert.equal(requested.length, 9);
  assert.equal(reviewed.length, 11);
});

test('clip preflight rejects a shot without an output frame before archive access or GPU work', async () => {
  await assert.rejects(prepareFullSceneClips([{ id: 'a', title: 'Tiny', durationSec: 0.01 }, ...scenes], {
    findArchived: async () => assert.fail('no archive lookup'), generate: async () => assert.fail('no provider call'),
    measure: async () => assert.fail('no review'), archive: async () => assert.fail('no archive write'),
  }), /kein Videobild/);
});

test('dependency handoff cannot be forged by a callback mutating the previous clip map', async () => {
  const requested: string[] = [];
  const clips = await prepareFullSceneClips(scenes.slice(0, 3), {
    findArchived: async (scene, _signal, previous) => {
      assert.equal(previous!.size, Number(scene.id.slice(1)) - 1);
      (previous as Map<string, string>).set('foreign', '/forged');
      return scene.id === 's1' ? '/archive/s1' : undefined;
    },
    generate: async (scene, _duration, previous) => {
      assert.equal(previous.has('foreign'), false);
      assert.equal(previous.get('s1'), '/archive/s1');
      (previous as Map<string, string>).clear();
      requested.push(scene.id); return blob;
    },
    measure: async () => 10,
    archive: async scene => '/archive/' + scene.id,
  });
  assert.deepEqual(requested, ['s2', 's3']);
  assert.deepEqual([...clips.keys()], ['s1', 's2', 's3']);
});

test('review and checkpoint failures stop dependent video work immediately', async () => {
  for (const failure of ['review', 'archive', 'duplicate', 'abort'] as const) {
    const requested: string[] = [], saved: string[] = [];
    const controller = new AbortController();
    await assert.rejects(prepareFullSceneClips(scenes.slice(0, 3), {
      generate: async scene => { requested.push(scene.id); return blob; },
      measure: async () => failure === 'review' && requested.length === 2 ? 3 : 10,
      archive: async scene => {
        if (scene.id === 's2' && failure === 'archive') throw Error('checkpoint');
        if (scene.id === 's2' && failure === 'abort') controller.abort();
        saved.push(scene.id);
        return failure === 'duplicate' ? '/same' : '/archive/' + scene.id;
      },
    }, undefined, controller.signal), /nicht vollständig|checkpoint|eindeutige|abort/i);
    assert.deepEqual(requested, ['s1', 's2']);
    assert.deepEqual(saved, failure === 'review' || failure === 'archive' ? ['s1'] : ['s1', 's2']);
  }
});

test('compose rejects partial, foreign, extra and duplicate strict clip coverage; local cut keeps only distinct own archives', () => {
  const input = scenes.slice(0, 3);
  const valid = new Map([['s3', '/api/projects/project/videos/c'], ['s1', '/api/projects/project/videos/a'], ['s2', '/api/projects/project/videos/b']]);
  const strict = compileProductionGraph(input, 'full-clips');
  assert.deepEqual([...resolveProductionVisuals(strict, projectId, valid).clips.keys()], ['s1','s2','s3']);
  for (const changed of [new Map([...valid].slice(0, 2)), new Map([...valid, ['s4', '/api/projects/project/videos/d']]), new Map([...valid, ['s1', '/api/projects/other/videos/a']]), new Map([...valid, ['s1', valid.get('s2')!]])]) {
    assert.throws(() => resolveProductionVisuals(strict, projectId, changed), /Clip-Abdeckung unvollständig/);
  }
  const local = compileProductionGraph(input, 'archive-cut');
  const mixed = new Map([...valid, ['s1', valid.get('s2')!], ['s4', '/api/projects/project/videos/d']]);
  assert.deepEqual([...resolveProductionVisuals(local, projectId, mixed).clips], [['s3', valid.get('s3')]]);
  assert.equal(resolveProductionVisuals(local, projectId, mixed).localCount, 2);
  const storyboard = compileProductionGraph(input, 'storyboard');
  assert.deepEqual([...resolveProductionVisuals(storyboard, projectId, new Map([['s2', 'blob:clip'], ['s4', 'blob:foreign']])).clips], [['s2', 'blob:clip']]);
});

test('scene director uses identical partial repair for accepted model groups and final scene timeline', async () => {
  const input = [5, 6, 10, 11];
  const result = await generateDirectorDraftInBatches(4, 29, 10, async () => ({
    title: 'Film', logline: 'Prämisse', concept: 'Filmstil', story: 'Handlung', screenplay: '',
    scenes: input.map((durationSec, i) => ({ title: 'Shot ' + i, location: 'Ort', timeOfDay: 'Nacht', durationSec, narrationText: 'Text', imagePrompt: 'Flur', videoPrompt: 'Move' })),
  }));
  assert.deepEqual(result.scenes.map(s => s.durationSec), [5, 6, 10, 8]);
  assert.deepEqual(prepareDirectorTimeline(input.map(durationSec => ({ durationSec })), 29, 10).map(s => s.durationSec), [5, 6, 10, 8]);
});
