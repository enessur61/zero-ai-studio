import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { StudioDelivery, StudioDeliverySummary } from '../src/types/zero.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { defaultStudioAudioEdit, readStudioPcmWav, renderStudioAudioEdit, inspectStudioAudioQuality } from '../lib/localAudioEditor.ts';
import { LocalArtifactShelf, MAX_LOCAL_ARTIFACTS, MAX_LOCAL_ARTIFACT_BYTES, rasterBlobFromDataUrl, rasterArtifactDataUrl, materializeStudioDelivery, readStudioDeliveryList, readStudioDeliverySummary, readStudioWorkspaceTasks } from '../src/zero/studio/localArtifactShelf.ts';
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

test('batch publication validates every WAV, deduplicates within the batch and publishes one atomic update', async () => {
  const shelf = new LocalArtifactShelf(), first = tone(220), second = tone(330);
  const existing = (await publish(shelf, first)).artifact;
  const changes: number[] = [];
  shelf.subscribe(() => changes.push(shelf.snapshot().length));
  const inputs = [first, second, second.slice(0, second.size, 'audio/wav')].map((blob, i) => ({ source: 'brain' as const, name: `batch-${i}.wav`, blob }));
  const result = await shelf.publishBatch(inputs);
  assert.deepEqual(result.map(item => item.reused), [true,false,true]);
  assert.equal(result[0].artifact,existing); assert.equal(result[1].artifact,result[2].artifact);
  assert.deepEqual(changes,[2]);
  assert.ok(Object.isFrozen(result));
  const snapshot = shelf.snapshot();
  await assert.rejects(shelf.publishBatch([{source:'brain',name:'new.wav',blob:tone(440)},{source:'brain',name:'broken.wav',blob:new Blob([new Uint8Array(100)],{type:'audio/wav'})}]),/PCM16/);
  assert.equal(shelf.snapshot(),snapshot); assert.deepEqual(changes,[2]);
});

test('batch failure at capacity, removal, logout and cancellation cannot insert valid prefixes', async () => {
  let authorized = true;
  const shelf = new LocalArtifactShelf(() => authorized);
  for(let i=0;i<MAX_LOCAL_ARTIFACTS-1;i++) await publish(shelf,tone(200+i*10));
  const initial=shelf.snapshot();
  const inputs=[tone(500),tone(600)].map((blob,i)=>({source:'brain' as const,name:`${i}.wav`,blob}));
  await assert.rejects(shelf.publishBatch(inputs),/Medienablage voll/);
  assert.equal(shelf.snapshot(),initial);
  const pending=shelf.publishBatch(inputs);
  shelf.remove(initial[0].id);
  await assert.rejects(pending,/freigabe wurde beendet/i);
  assert.equal(shelf.snapshot().length,MAX_LOCAL_ARTIFACTS-2);
  const abort=new AbortController();
  const cancelled=shelf.publishBatch(inputs,abort.signal); abort.abort();
  await assert.rejects(cancelled,{name:'AbortError'});
  assert.equal(shelf.snapshot().length,MAX_LOCAL_ARTIFACTS-2);
  const logout=shelf.publishBatch(inputs); authorized=false;
  await assert.rejects(logout,/Sitzung/); assert.equal(shelf.snapshot().length,0);
  shelf.close();
});


async function deliveryFixture(wav = tone()): Promise<{ response: StudioDelivery; summary: StudioDeliverySummary }> {
  const bytes = Buffer.from(await wav.arrayBuffer());
  const srt = '1\n00:00:00,000 --> 00:00:02,000\nZERO';
  const files: StudioDelivery['files'] = [
    { format: 'srt', text: srt, byteLength: Buffer.byteLength(srt), sha256: createHash('sha256').update(srt).digest('hex') },
    { format: 'wav', text: bytes.toString('base64'), byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
  ];
  const response: StudioDelivery = { runId: 'run', projectId: 'project', projectVersion: 3,
    projectUpdatedAt: '2026-12-10T12:00:00Z', projectTitle: 'Projekt A', kind: 'studio-assets-v1', files };
  return { response, summary: readStudioDeliverySummary(response)! };
}

test('delivery materialization verifies every selected file, rejects mismatched scope, malformed manifests and payloads', async () => {
  const { response, summary } = await deliveryFixture();
  assert.ok(summary);
  assert.deepEqual(readStudioDeliveryList([response]), [summary]);
  for (const bad of [[summary, summary], Array(21).fill(summary), Array(1), [null], [{ ...summary, kind: '__proto__' }], [{ ...summary, files: [summary.files[0]] }]]) {
    assert.throws(() => readStudioDeliveryList(bad), /Resultat/);
  }
  const files = await materializeStudioDelivery(summary, response);
  assert.equal(files.length, 2);
  assert.match(await files[0].blob.text(), /ZERO/);
  assert.equal(files[1].origin.projectVersion, 3);
  for (const altered of [
    { ...response, runId: 'other' }, { ...response, projectId: 'other' },
    { ...response, projectVersion: 4 }, { ...response, projectUpdatedAt: '2026-12-10T12:01:00Z' },
    { ...response, files: response.files.slice(0, 1) },
    { ...response, files: [{ ...response.files[0], text: response.files[0].text.replace('ZERO','FAKE') }, response.files[1]] },
    { ...response, files: [response.files[0], { ...response.files[1], text: response.files[1].text.slice(0, -4) + 'AAAA' }] },
    { ...response, files: [{ ...response.files[0], sha256: '0'.repeat(64) }, response.files[1]] },
  ]) await assert.rejects(materializeStudioDelivery(summary, altered), /Dateinachweis/);
  const abort = new AbortController(); const pending = materializeStudioDelivery(summary, response, abort.signal); abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const samples = new Float32Array(1600);
  const silent = audioBufferToWavBlob({ length: samples.length, sampleRate: 16000, numberOfChannels: 1, getChannelData: () => samples });
  const invalid = await deliveryFixture(silent);
  await assert.rejects(materializeStudioDelivery(invalid.summary, invalid.response), /wechselndes Signal/);
});

test('shelf preserves verified delivery origins and never merges foreign project copies by content alone', async () => {
  const { response, summary } = await deliveryFixture();
  const wav = (await materializeStudioDelivery(summary, response))[1];
  const shelf = new LocalArtifactShelf();
  const ordinary = await publish(shelf, wav.blob);
  const input = { source: 'brain' as const, name: wav.name, blob: wav.blob, deliveryOrigin: wav.origin };
  const first = await shelf.publish(input);
  assert.notEqual(first.artifact.id, ordinary.artifact.id);
  const second = await shelf.publish({ ...input, blob: wav.blob.slice(0, wav.blob.size, 'audio/wav') });
  assert.equal(second.reused, true);
  assert.equal(second.artifact, first.artifact);
  assert.ok(Object.isFrozen(first.artifact.deliveryOrigin));
  const other = await shelf.publish({ ...input, deliveryOrigin: { ...wav.origin, projectId: 'other', projectTitle: 'Projekt B' } });
  assert.notEqual(other.artifact.id, first.artifact.id);
  assert.equal(other.artifact.deliveryOrigin?.projectId, 'other');
  const snapshot = shelf.snapshot();
  await assert.rejects(shelf.publish({ ...input, deliveryOrigin: { ...wav.origin, sha256: '0'.repeat(64) } }), /passt nicht/);
  await assert.rejects(shelf.publish({ ...input, source: 'audio' }), /Herkunft/);
  await assert.rejects(shelf.publish({ ...input, deliveryOrigin: { ...wav.origin, projectVersion: 0 } }), /Herkunft/);
  assert.equal(shelf.snapshot(), snapshot);
  const pending = shelf.publish({ ...input, deliveryOrigin: { ...wav.origin, runId: 'late' } }); shelf.close();
  await assert.rejects(pending, /Sitzung/);
  assert.equal(shelf.snapshot().length, 0);
});

test('workspace metadata reader rejects malformed and ambiguous control actions', () => {
  const valid = { runId: 'r1', projectId: 'p', projectVersion: 1, projectTitle: 'P', projectUpdatedAt: '2026-12-10T12:00:00Z',
    kind: 'studio-assets-v1', status: 'fehler', revision: 'a'.repeat(64), current: true, completedSteps: 4, totalSteps: 6, canCancel: false, canResume: false,
    recovery: { retainedSteps: 4, remainingSteps: 2 } };
  assert.deepEqual(readStudioWorkspaceTasks([valid]), [valid]);
  for (const bad of [Array(1), [valid, valid], Array(21).fill(valid), [null], [{ ...valid, canCancel: true }],
    [{ ...valid, current: false }], [{ ...valid, revision: 'bad' }], [{ ...valid, recovery: { retainedSteps: 5, remainingSteps: 1 } }],
    [{ ...valid, recoverySourceId: 'other', recoveryRetainedSteps: 4 }], [{ ...valid, recovery: undefined, recoverySuccessorId: 'r1' }],
    [{ ...valid, kind: '__proto__' }]]) assert.throws(() => readStudioWorkspaceTasks(bad), /Auftragsübersicht/);
  const copy = readStudioWorkspaceTasks([{ ...valid, artifact: { text: 'not metadata' } }]);
  assert.equal('artifact' in copy[0], false);
});

test('prepared delivery audio keeps separate source and derived hashes, reuses local copies and rejects stale session work', async () => {
  const { response, summary } = await deliveryFixture();
  const wav = (await materializeStudioDelivery(summary, response))[1];
  const shelf = new LocalArtifactShelf();
  const original = await shelf.publish({ source: 'brain', name: wav.name, blob: wav.blob, deliveryOrigin: wav.origin });
  const prepared = await shelf.prepareDeliveryAudio(wav);
  assert.notEqual(prepared.artifact.id, original.artifact.id);
  assert.equal(prepared.artifact.deliveryOrigin?.derivation?.sourceSha256, wav.sha256);
  assert.ok(Object.isFrozen(prepared.artifact.deliveryOrigin?.derivation));
  assert.equal((await readStudioPcmWav(prepared.artifact.blob)).sampleRate, 48000);
  assert.equal((await shelf.prepareDeliveryAudio(wav)).artifact, prepared.artifact);
  assert.equal(shelf.snapshot().length, 2);
  const changed = await shelf.prepareDeliveryAudio({ ...wav, origin: { ...wav.origin, projectId: 'other' } });
  assert.notEqual(changed.artifact.id, prepared.artifact.id);
  await assert.rejects(shelf.prepareDeliveryAudio({ ...wav, sha256: '0'.repeat(64) }), /Quellnachweis/);
  await assert.rejects(shelf.publish({ source: 'brain', name: wav.name, blob: wav.blob,
    deliveryOrigin: { ...wav.origin, derivation: { sourceSha256: '1'.repeat(64), preset: 'quality-mono-48khz-v2' } } }), /Bearbeitungsnachweis/);
  const already = await deliveryFixture(tone(220, .12, 48000));
  const readyWav = (await materializeStudioDelivery(already.summary, already.response))[1];
  const ready = await shelf.prepareDeliveryAudio(readyWav);
  assert.equal(ready.artifact.blob, readyWav.blob); assert.equal(ready.artifact.deliveryOrigin?.derivation, undefined);
  const pending = shelf.prepareDeliveryAudio({ ...wav, origin: { ...wav.origin, runId: 'late' } });
  shelf.clear(); await assert.rejects(pending, /Sitzung/); assert.equal(shelf.snapshot().length, 0);
  const token = new AbortController(); token.abort();
  await assert.rejects(shelf.prepareDeliveryAudio(wav, token.signal), { name: 'AbortError' });
  const closed = shelf.prepareDeliveryAudio(wav); shelf.close();
  await assert.rejects(closed, /Sitzung/); assert.equal(shelf.snapshot().length, 0);
});


test('delivery quality copy corrects measured DC and retains source proof; malformed SRT is refused even with matching hashes', async () => {
  const sampleRate=16000, frames=8000;
  const samples=Float32Array.from({length:frames},(_,i)=>.2+.3*Math.sin(i*2*Math.PI*220/sampleRate));
  const source=audioBufferToWavBlob({length:frames,numberOfChannels:1,sampleRate,getChannelData:()=>samples});
  const {response,summary}=await deliveryFixture(source);
  const files=await materializeStudioDelivery(summary,response);
  const shelf=new LocalArtifactShelf();
  const repaired=await shelf.prepareDeliveryAudio(files[1]);
  const quality=inspectStudioAudioQuality(await readStudioPcmWav(repaired.artifact.blob));
  assert.ok(Math.abs(quality.dc[0])<.001);
  assert.equal(repaired.artifact.deliveryOrigin?.derivation?.sourceSha256,files[1].sha256);
  assert.equal(repaired.artifact.deliveryOrigin?.derivation?.preset,'quality-mono-48khz-v2');
  assert.equal((await shelf.prepareDeliveryAudio(files[1])).artifact,repaired.artifact);
  assert.deepEqual(Buffer.from(await source.arrayBuffer()),Buffer.from(await files[1].blob.arrayBuffer()));
  const text='1\n00:00:00,000 --> 00:00:00,000\nZERO';
  const malformed={...response,files:[{...response.files[0],text,sha256:createHash('sha256').update(text).digest('hex'),byteLength:Buffer.byteLength(text)},response.files[1]]};
  await assert.rejects(materializeStudioDelivery(readStudioDeliverySummary(malformed)!,malformed),/SRT-Nummerierung/);
  assert.equal(shelf.snapshot().length,1);
});
