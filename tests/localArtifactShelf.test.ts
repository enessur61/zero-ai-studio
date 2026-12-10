import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { defaultStudioAudioEdit, readStudioPcmWav, renderStudioAudioEdit } from '../lib/localAudioEditor.ts';
import { LocalArtifactShelf, MAX_LOCAL_ARTIFACTS, MAX_LOCAL_ARTIFACT_BYTES, rasterBlobFromDataUrl, rasterArtifactDataUrl } from '../src/zero/studio/localArtifactShelf.ts';
import { executeLocalStudioCommand } from '../src/zero/studio/localStudioAssistant.ts';
import { compileProjectMontage, createMontageLocalMedia, defaultMontageDraft, montageSourcesCurrent, prepareProjectMontage, type MontageProject } from '../src/zero/studio/projectMontage.ts';
import { createKernelTasks, KernelSessionEpoch, reduceKernelTasks, reportOwnedTask, taskRows } from '../src/zero/kernel/taskRegistry.ts';

function tone(freq = 220, seconds = .12, sampleRate = 16000, channels = 1): Blob {
  const frames = Math.round(seconds * sampleRate);
  const samples = Float32Array.from({ length: frames }, (_, i) => .3 * Math.sin(i * 2 * Math.PI * freq / sampleRate));
  return audioBufferToWavBlob({ length: frames, sampleRate, numberOfChannels: channels, getChannelData: () => samples });
}
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const publish = (shelf: LocalArtifactShelf, blob: Blob, name = 'tone.wav') => shelf.publish({ source: 'music', name, blob });

test('shelf deduplicates verified byte-identical media across studios, preserves first entry and never evicts originals', async () => {
  const shelf = new LocalArtifactShelf(), original = tone();
  const changes: number[] = [];
  const unsubscribe = shelf.subscribe(() => changes.push(shelf.snapshot().length));
  const first = await publish(shelf, original, '../Sound\n.wav');
  const duplicate = await shelf.publish({ source: 'audio', name: 'new-name.wav', blob: original.slice(0, original.size, 'audio/wav') });
  assert.equal(first.reused, false); assert.equal(duplicate.reused, true);
  assert.equal(duplicate.artifact, first.artifact);
  assert.equal(first.artifact.blob, original);
  assert.equal(first.artifact.source, 'music'); assert.doesNotMatch(first.artifact.name, /[\/\\\n]/);
  assert.match(first.artifact.id, /^audio\/wav:[a-f0-9]{64}$/);
  assert.equal(shelf.read(first.artifact.id, 'image'), undefined);
  assert.equal(shelf.read(first.artifact.id, 'audio'), first.artifact);
  assert.ok(Object.isFrozen(shelf.snapshot()) && Object.isFrozen(first.artifact));
  const different = await publish(shelf, tone(250), '../Sound\n.wav');
  assert.notEqual(different.artifact.id, first.artifact.id);
  shelf.remove(first.artifact.id); assert.equal(shelf.read(first.artifact.id, 'audio'), undefined);
  assert.deepEqual(changes, [1, 2, 1]);
  assert.equal(first.artifact.blob.size, original.size);
  unsubscribe(); shelf.clear(); assert.deepEqual(changes, [1, 2, 1]);
});

test('unverified formats, silent or clipped audio and invalid media never enter the shelf', async () => {
  const shelf = new LocalArtifactShelf();
  await assert.rejects(publish(shelf, new Blob(['https://example.test/clip.wav'], { type: 'text/plain' })), /Nicht unterstütztes/);
  await assert.rejects(publish(shelf, new Blob([new Uint8Array(100)], { type: 'audio/wav' })), /PCM16/);
  const blank = new Float32Array(1600);
  const silent = audioBufferToWavBlob({ length: blank.length, sampleRate: 16000, numberOfChannels: 1, getChannelData: () => blank });
  await assert.rejects(publish(shelf, silent), /wechselndes Signal/);
  const clipped = audioBufferToWavBlob({ length: blank.length, sampleRate: 16000, numberOfChannels: 1, getChannelData: () => blank.fill(1) });
  await assert.rejects(publish(shelf, clipped), /abgeschnittene Signalspitzen/);
  await assert.rejects(shelf.publish({ source: 'image', name: 'fake.png', blob: new Blob(['not a real png'], { type: 'image/png' }) }), /Dateiformat/);
  await assert.rejects(shelf.publish({ source: 'image', name: 'private.svg', blob: new Blob(['<svg>no</svg>'], { type: 'image/svg+xml' }) }), /Nicht unterstütztes/);
  assert.deepEqual(shelf.snapshot(), []);
});

test('explicit item limit admits duplicate reuse at capacity and rejects new media until removal', async () => {
  const shelf = new LocalArtifactShelf();
  for (let i = 0; i < MAX_LOCAL_ARTIFACTS; i++) await publish(shelf, tone(200 + i * 10));
  assert.equal(shelf.snapshot().length, MAX_LOCAL_ARTIFACTS);
  const snapshot = shelf.snapshot();
  assert.equal((await publish(shelf, tone(200))).reused, true);
  await assert.rejects(publish(shelf, tone(400)), /Medienablage voll/);
  assert.equal(shelf.snapshot(), snapshot);
  shelf.remove(snapshot[0].id); await publish(shelf, tone(400));
  assert.equal(shelf.snapshot().length, MAX_LOCAL_ARTIFACTS);
});

test('byte limit rejects aggregate growth without silently removing verified media', async () => {
  const shelf = new LocalArtifactShelf();
  await publish(shelf, tone(220, 60, 48000, 2));
  await publish(shelf, tone(330, 60, 48000, 2));
  const snapshot = shelf.snapshot();
  const incoming = tone(440, 16, 48000, 2);
  assert.ok(snapshot.reduce((sum, item) => sum + item.blob.size, incoming.size) > MAX_LOCAL_ARTIFACT_BYTES);
  await assert.rejects(publish(shelf, incoming), /Medienablage voll/);
  assert.equal(shelf.snapshot(), snapshot);
});

test('clear, logout, abort and session replacement invalidate pending publication and old callbacks', async () => {
  let authorized = true;
  const shelf = new LocalArtifactShelf(() => authorized);
  const first = publish(shelf, tone());
  await assert.rejects(publish(shelf, tone(440)), /bereits geprüft/);
  shelf.clear(); await assert.rejects(first, /freigabe wurde beendet/i);
  assert.equal(shelf.snapshot().length, 0);
  const cancel = new AbortController();
  const second = shelf.publish({ source: 'brain', name: 'cancel.wav', blob: tone() }, cancel.signal);
  cancel.abort(); await assert.rejects(second, { name: 'AbortError' });
  const third = publish(shelf, tone());
  authorized = false;
  await assert.rejects(third, /Sitzung/); assert.equal(shelf.snapshot().length, 0);
  authorized = true;
  const fourth = publish(shelf, tone()); shelf.close();
  await assert.rejects(fourth, /Sitzung/);
  await assert.rejects(publish(shelf, tone()), /Sitzung/);
  assert.equal(shelf.isOpen(), false);
});

test('assistant-to-audio-to-montage reuses actual PCM without a project write or mutation', async () => {
  const shelf = new LocalArtifactShelf(), source = tone(440, 4, 24000, 2);
  const before = Buffer.from(await source.arrayBuffer());
  const normalized = await executeLocalStudioCommand('Audio: normalisieren mono', { sources: [], audio: source });
  const first = await shelf.publish({ source: 'brain', name: normalized.files[0].fileName, blob: normalized.files[0].blob });
  const imported = shelf.read(first.artifact.id, 'audio')!;
  const pcm = await readStudioPcmWav(imported.blob);
  const edited = await renderStudioAudioEdit(pcm, { ...defaultStudioAudioEdit(pcm), startSec: 1, endSec: 3, fadeInSec: .1, fadeOutSec: .1 });
  const second = await shelf.publish({ source: 'audio', name: 'edit.wav', blob: edited.blob });
  const local = await createMontageLocalMedia(second.artifact);
  assert.equal(local.type, 'audio'); assert.equal('modelId' in local, false);
  const project: MontageProject = { id: 'existing', version: 3, updatedAt: 'now', assets: [{ id: 'image', type: 'image', url: png, title: 'Image', modelId: 'original', createdAt: 'before' }] };
  const snapshot = structuredClone(project);
  const draft = { ...defaultMontageDraft(project), shots: [{ assetId: 'image', durationSec: 2, camera: 'Statisch' as const, caption: '' }], soundtrackId: local.id };
  const plan = compileProjectMontage(project, draft, [local]);
  const prepared = await prepareProjectMontage(plan, new AbortController().signal, async () => ({ width: 640, height: 360 }));
  assert.equal(prepared.audioDurationSec, 2); assert.equal(plan.soundtrackType, 'audio');
  assert.equal(montageSourcesCurrent(project, plan, [local]), true);
  assert.equal(montageSourcesCurrent(project, plan), false);
  assert.equal(montageSourcesCurrent({ ...project, assets: [...project.assets, { ...project.assets[0], id: local.id, type: 'audio', url: local.url }] }, plan), false, 'a local copy must not silently change into a project source');
  assert.equal(montageSourcesCurrent({ ...project, version: 4 }, plan, [local]), false);
  assert.equal(montageSourcesCurrent(project, plan, [{ ...local, url: local.url.slice(0, -4) }]), false);
  assert.throws(() => compileProjectMontage(project, draft, [{ ...local, bytes: 16 }]), /Montagequellen/);
  assert.throws(() => compileProjectMontage({ ...project, assets: [...project.assets, { ...project.assets[0], id: local.id }] }, draft, [local]), /eindeutig/);
  assert.deepEqual(project, snapshot); assert.deepEqual(Buffer.from(await source.arrayBuffer()), before);
  shelf.remove(second.artifact.id); // Already adopted cut remains a deliberate local copy.
  assert.equal(montageSourcesCurrent(project, plan, [local]), true);
  const tooLong = compileProjectMontage(project, { ...draft, shots: [{ ...draft.shots[0], durationSec: 3 }] }, [local]);
  await assert.rejects(prepareProjectMontage(tooLong, new AbortController().signal, async () => ({ width: 640, height: 360 })), /kürzer/);
});

test('raster conversion preserves exact bytes and rejects unsupported formats', async () => {
  const blob = rasterBlobFromDataUrl(png);
  assert.equal(await rasterArtifactDataUrl(blob), png);
  await assert.rejects(rasterArtifactDataUrl(new Blob(['bad PNG'], { type: 'image/png' })), /Rasterbilder/);
  assert.throws(() => rasterBlobFromDataUrl('https://example.test/p.png'), /Rasterbilder/);
});

test('local assistant and montage task reports coexist with film and music and reject stale session callbacks', () => {
  const epoch = new KernelSessionEpoch(), ticket = epoch.capture();
  let tasks = createKernelTasks(), cancelled = 0;
  const dispatch = (event: Parameters<typeof reduceKernelTasks>[1]) => { tasks = reduceKernelTasks(tasks, event); };
  reportOwnedTask(epoch, ticket, dispatch, 'director', { state: 'running', label: 'Film', percent: 5 });
  reportOwnedTask(epoch, ticket, dispatch, 'music', { state: 'ready', label: 'WAV', percent: 100 });
  reportOwnedTask(epoch, ticket, dispatch, 'local', { state: 'running', label: 'Lokaler Befehl', percent: 0, cancel: () => cancelled++ });
  reportOwnedTask(epoch, ticket, dispatch, 'montage', { state: 'running', label: 'Montage', percent: 42 });
  assert.deepEqual(taskRows(tasks).map(row => row.id), ['director', 'music', 'local', 'montage']);
  tasks.local?.cancel?.(); assert.equal(cancelled, 1);
  reportOwnedTask(epoch, ticket, dispatch, 'local', null); assert.equal(tasks.montage?.percent, 42);
  epoch.invalidate(); dispatch({ type: 'reset' });
  assert.equal(reportOwnedTask(epoch, ticket, dispatch, 'montage', { state: 'ready', label: 'late', percent: 100 }), false);
  assert.deepEqual(taskRows(tasks), []);
});
