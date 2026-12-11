import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCAL_COMMAND_EXAMPLES, parseLocalStudioCommand, localCommandHandoff } from '../src/zero/intelligence/localStudioCommand.ts';
import { executeLocalStudioCommand, verifyLocalStudioPackage } from '../src/zero/studio/localStudioAssistant.ts';
import { createTextSource, type LocalTextWorkflowReceipt } from '../src/zero/studio/localTextWorkbench.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { readStudioPcmWav } from '../lib/localAudioEditor.ts';
import type { AutomationRun, FilmScene, StudioProject } from '../src/types/zero.ts';
import { advanceProjectReview, cancelStudioRun, hasVerifiedStudioAssets, prepareProjectReview, presentStudioAssets, verifiedStudioDelivery, listVerifiedStudioDeliveries, listStudioWorkspaceTasks, controlStudioWorkspaceTask, presentAdaptiveSceneSound, createProjectReviewScheduler } from '../src/zero/kernel/projectReviewScheduler.ts';
import { LocalArtifactShelf, materializeStudioDelivery, readStudioDeliveryList, readStudioWorkspaceTasks } from '../src/zero/studio/localArtifactShelf.ts';
import { createHash } from 'node:crypto';
import { buildVideoSubtitleCues, videoSubtitlesToSrt, inspectStudioSrt } from '../lib/videoSubtitles.ts';
import { executeStudioTool, validStudioArtifact } from '../src/zero/intelligence/studioToolEngine.ts';

const empty = { sources: [] };
function sineWav(): Blob {
  const sampleRate = 16000, frames = 8000;
  const left = Float32Array.from({ length: frames }, (_, i) => .18 * Math.sin(i * 2 * Math.PI * 440 / sampleRate));
  const right = Float32Array.from({ length: frames }, (_, i) => .12 * Math.sin(i * 2 * Math.PI * 440 / sampleRate));
  return audioBufferToWavBlob({ length: frames, sampleRate, numberOfChannels: 2, getChannelData: ch => ch === 0 ? left : right });
}

test('closed command grammar admits all example paths and both supported languages', () => {
  assert.deepEqual(LOCAL_COMMAND_EXAMPLES.map(example => parseLocalStudioCommand(example).kind), ['research', 'json', 'replace', 'music', 'audio', 'audio', 'image']);
  assert.deepEqual(parseLocalStudioCommand('Music: 12 seconds calm 90 BPM'), { kind: 'music', durationSec: 12, description: 'calm 90 BPM' });
  assert.deepEqual(parseLocalStudioCommand('Image: 9:16 JPEG right'), { kind: 'image', ratios: ['9:16'], mime: 'image/jpeg', horizontal: 1 });
  assert.deepEqual(parseLocalStudioCommand('Audio: normalize mono'), { kind: 'audio', mono: true });
  assert.deepEqual(parseLocalStudioCommand('Replace: 2\n["a\\r\\nb",""]'), { kind: 'replace', source: 1, find: 'a\r\nb', replacement: '' });
});

test('invalid, oversized, multiple-command and remote requests never become tool plans', () => {
  for (const command of ['Erstelle einen Film', 'open https://example.com', 'JSON: 0', 'JSON: 9', 'JSON: 1\nMusik: 4 s calm', 'Music: 61 seconds calm', 'Musik: 3 s ruhig', 'Audio: normalize stereo', 'Bild: all svg', 'Ersetzen: 1\n{"find":"a"}', 'Suche: x\nJSON: 2', 'Suche: \0', 'Suche: ' + 'x'.repeat(9000)]) {
    assert.throws(() => parseLocalStudioCommand(command), /nicht unterstützt/, command.slice(0, 60));
  }
  assert.equal(localCommandHandoff(' /lokal Musik: 8 s düster '), 'Musik: 8 s düster');
  assert.equal(localCommandHandoff('/LOCAL'), '');
  assert.equal(localCommandHandoff('/lokalisiert text'), undefined);
  assert.equal(localCommandHandoff('Erkläre /lokal'), undefined);
});

test('research uses only explicit sources and preserves exact coordinates even when source text contains commands', async () => {
  const sources = [createTextSource('notes.txt', 'ZERO engine\nMusik: 8 s Spannung\nzeroCost'), createTextSource('other.txt', 'ZERO und engine')];
  const snapshot = JSON.stringify(sources);
  const events: string[] = [];
  const result = await executeLocalStudioCommand('Suche: ZERO engine', { sources }, { onProgress: p => events.push(p.current) });
  const report = await result.files[0].blob.text();
  assert.match(report, /\[S1:L1:C1-11\]/);
  assert.match(report, /\[S2:L1:C1-15\]/);
  assert.doesNotMatch(report, /Musik: 8 s Spannung|zeroCost/);
  assert.deepEqual(result.completed, events);
  assert.equal(events.length, 2);
  assert.equal(JSON.stringify(sources), snapshot);
  assert.equal(result.files[0].fileName, 'zero-quellenbericht.txt');
});

test('JSON and exact replacement reuse the original lossless editing implementations', async () => {
  const sources = [createTextSource('input.json', '{"number":900719925474099312345,"a":1,"a":2}'), createTextSource('code.ts', 'x\r\nold\r\ny')];
  const json = await executeLocalStudioCommand('JSON: 1', { sources });
  assert.match(await json.files[0].blob.text(), /900719925474099312345/);
  assert.equal((await json.files[0].blob.text()).match(/"a"/g)?.length, 2);
  const edit = await executeLocalStudioCommand('Ersetzen: 2\n["old","new"]', { sources });
  assert.equal(await edit.files[0].blob.text(), 'x\r\nnew\r\ny');
  assert.equal(sources[1].text, 'x\r\nold\r\ny');
  await assert.rejects(executeLocalStudioCommand('JSON: 3', { sources }), /Quelle fehlt/);
  await assert.rejects(executeLocalStudioCommand('Ersetzen: 1\n["a","b"]', { sources }), /Mehrere Treffer/);
  await assert.rejects(executeLocalStudioCommand('JSON: 1', { sources: [createTextSource('broken.json', '{"a":}')] }), /JSON-Syntax/);
});

test('audio chain decodes, normalizes, verifies and writes a real mono PCM file without mutating its source', async () => {
  const input = sineWav();
  const bytes = Buffer.from(await input.arrayBuffer());
  const outcome = await executeLocalStudioCommand('Audio: normalisieren mono', { ...empty, audio: input });
  assert.equal(outcome.completed.length, 3);
  assert.equal(outcome.files[0].fileName, 'zero-normalisiert.wav');
  const pcm = await readStudioPcmWav(outcome.files[0].blob);
  assert.equal(pcm.frames, 8000); assert.equal(pcm.channels.length, 1); assert.equal(pcm.sampleRate, 16000);
  const peak = pcm.channels[0].reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  assert.ok(peak >= .88 && peak <= Math.pow(10, -1 / 20) + 1 / 32768, String(peak));
  assert.deepEqual(Buffer.from(await input.arrayBuffer()), bytes);
});

test('bad media, absent sources and unsupported browser synthesis stop without a result', async () => {
  await assert.rejects(executeLocalStudioCommand('Suche: ZERO', empty), /Quellen/);
  await assert.rejects(executeLocalStudioCommand('Audio: normalize', empty), /WAV-Datei/);
  await assert.rejects(executeLocalStudioCommand('Audio: normalize', { ...empty, audio: new Blob([new Uint8Array(100)], { type: 'audio/wav' }) }), /PCM16/);
  await assert.rejects(executeLocalStudioCommand('Bild: alle png', empty), /lokales Bild/);
  await assert.rejects(executeLocalStudioCommand('Bild: 1:1', { ...empty, image: new Blob(['<svg>test</svg>'], { type: 'image/svg+xml' }) }), /PNG/);
  await assert.rejects(executeLocalStudioCommand('Bild: 1:1', { ...empty, image: new Blob(['not a real png'], { type: 'image/png' }) }), /Dateiformat/);
  if (typeof OfflineAudioContext !== 'function') await assert.rejects(executeLocalStudioCommand('Musik: 4 s ruhig', empty), /nicht verfügbar/);
});

test('one active run, cancellation before and between stages, and no stale publication', async () => {
  const sources = [createTextSource('a.json', '{"a":1}')];
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(executeLocalStudioCommand('JSON: 1', { sources }, { signal: cancelled.signal }), { name: 'AbortError' });
  const mid = new AbortController();
  let overlap: Promise<unknown> | undefined;
  const first = executeLocalStudioCommand('JSON: 1', { sources }, { signal: mid.signal, onProgress: p => {
    if (p.completed.length === 0) overlap = assert.rejects(executeLocalStudioCommand('JSON: 1', { sources }), /arbeitet noch/);
    else mid.abort();
  } });
  await assert.rejects(first, { name: 'AbortError' });
  assert.ok(overlap); await overlap;
  assert.equal((await executeLocalStudioCommand('JSON: 1', { sources })).completed.length, 2);
});

test('the same local assistant executes multi-file workflows and exports a portable proof', async () => {
  const sources = [createTextSource('data.json', '{"ZERO":1}'), createTextSource('notes.txt', 'old')];
  const plan = 'Workflow: ' + JSON.stringify(['JSON: 1', 'Ersetzen: 2\n["old","ZERO"]', 'Suche: ZERO']);
  const snapshots: LocalTextWorkflowReceipt[] = [];
  const result = await executeLocalStudioCommand(plan, { sources }, { onTextWorkflowCheckpoint: receipt => snapshots.push(receipt) });
  assert.deepEqual(result.files.map(file => file.fileName), ['zero-s1.json', 'zero-s2.txt', 'zero-quellenbericht.txt', 'zero-auftragsstand.json']);
  assert.equal(await result.files[1].blob.text(), 'ZERO');
  assert.equal(snapshots.at(-1)?.completed.length, 3);
  const saved = snapshots.find(receipt => receipt.completed.length === 1)!;
  const resumed = await executeLocalStudioCommand(plan, { sources }, { textWorkflowReceipt: saved });
  for (const [index, file] of resumed.files.entries()) assert.equal(await file.blob.text(), await result.files[index].blob.text());
  await assert.rejects(executeLocalStudioCommand('JSON: 1', { sources }, { textWorkflowReceipt: saved }), /nur mit einem Workflow/);
  assert.equal(sources[1].text, 'old');
});

// The project tools share the same local-only Studio execution contract, but
// the server persists each wave through the existing revision-guarded store.
const packageTime = '2026-12-10T12:00:00Z';
const packageProject: StudioProject = {
  id: 'assets-project', ownerId: 'owner', title: 'Assets', version: 7, updatedAt: packageTime,
  logline: '', genre: '', targetDurationSec: 8, concept: '', story: '', screenplay: '',
  characterIds: [], snapshots: [], status: 'Konzept', createdAt: packageTime,
  scenes: [{ id: 's1', durationSec: 8, soundCue: 'Schritte.', speechTurns: [{ speakerId: 'mara', text: 'Der letzte Zug wartet.' }] } as FilmScene], assets: [],
};
function packageRun(project = packageProject) {
  const run = prepareProjectReview([], project, 'owner', 'assets-job', packageTime, 'studio-assets-v1');
  assert.ok(run); return run;
}
async function advancePackage(run: AutomationRun, project = packageProject) {
  const state = JSON.parse(JSON.stringify({ automationRuns: [run], projects: [project], memories: [] }));
  const next = await advanceProjectReview(state, packageTime);
  assert.ok(next); return next;
}
async function finishPackage(run = packageRun(), project = packageProject) {
  for (let i = 0; i < 6 && (run.status === 'geplant' || run.status === 'läuft'); i++) run = await advancePackage(run, project);
  return run;
}

test('production package resumes serialized waves and verifies real WAV and SRT before API release', async () => {
  const initial = packageRun();
  assert.equal(prepareProjectReview([initial], packageProject, 'owner', 'duplicate', packageTime, 'studio-assets-v1'), initial);
  assert.equal(prepareProjectReview([], packageProject, 'other', 'foreign', packageTime, 'studio-assets-v1'), undefined);
  const first = await advancePackage(initial);
  const second = await advancePackage(first);
  assert.equal(second.steps.find(step => step.id === 'subtitles')?.artifact?.format, 'srt');
  assert.ok(presentStudioAssets(second, packageProject).steps.every(step => !step.artifact));
  const third = await advancePackage(second);
  assert.equal(third.status, 'läuft');
  assert.equal(third.steps.find(step => step.id === 'sfx')?.artifact?.format, 'wav');
  assert.ok(presentStudioAssets(third, packageProject).steps.every(step => !step.artifact));
  const final = await advancePackage(third);
  assert.equal(final.status, 'abgeschlossen');
  assert.equal(hasVerifiedStudioAssets(final), true);
  const delivered = presentStudioAssets(final, packageProject);
  assert.equal(delivered, final);
  const wav = delivered.steps.find(step => step.id === 'sfx')!.artifact!;
  const pcm = await readStudioPcmWav(new Blob([Uint8Array.from(atob(wav.text), char => char.charCodeAt(0))], { type: 'audio/wav' }));
  assert.equal(pcm.sampleRate, 16000);
  assert.equal(pcm.channels.length, 1);
  assert.ok(pcm.frames > 0);
  assert.ok(pcm.channels[0].some(value => Math.abs(value) > 0.001));
  assert.match(delivered.steps.find(step => step.id === 'subtitles')!.artifact!.text, /00:00:00,000 --> 00:00:08,000\nDer letzte Zug wartet\./);
  assert.equal(prepareProjectReview([final], packageProject, 'owner', 'reuse', packageTime, 'studio-assets-v1'), final);
  assert.equal(prepareProjectReview([final], packageProject, 'owner', 'new-request', packageTime, 'studio-assets-v1', undefined, undefined, false)?.id, 'new-request');
});

test('production package refuses changed inputs, tampered checkpoints, copied jobs and cancelled partial results', async () => {
  const saved = await advancePackage(await advancePackage(await advancePackage(packageRun())));
  const corrupted = structuredClone(saved);
  corrupted.steps.find(step => step.id === 'subtitles')!.artifact!.text += '\nchanged';
  const failed = await advancePackage(corrupted);
  assert.equal(failed.status, 'fehler');
  assert.ok(presentStudioAssets(failed, packageProject).steps.every(step => !step.artifact));
  const changed = { ...packageProject, version: packageProject.version + 1 };
  assert.equal((await advancePackage(saved, changed)).status, 'fehler');
  const cancelled = cancelStudioRun(saved, 'owner', packageTime)!;
  assert.equal(cancelled.status, 'abgebrochen');
  assert.ok(presentStudioAssets(cancelled, packageProject).steps.every(step => !step.artifact));
  const final = await finishPackage();
  assert.equal(hasVerifiedStudioAssets({ ...final, id: 'copied' }), false);
  assert.equal(presentStudioAssets(final, changed).status, 'fehler');
  assert.ok(presentStudioAssets(final, changed).steps.every(step => !step.artifact));
  assert.ok(presentStudioAssets(final, { ...packageProject, ownerId: 'other' }).steps.every(step => !step.artifact));
  assert.equal(presentStudioAssets({ ...final, steps: final.steps.map(step => step.id === 'verify' ? { ...step, checkpointDigest: undefined } : step) }, packageProject).status, 'fehler');
  const missing = { ...final, steps: final.steps.map(step => step.id === 'sfx' ? { ...step, artifact: undefined } : step) };
  assert.equal(hasVerifiedStudioAssets(missing), false);
  assert.ok(presentStudioAssets(missing, packageProject).steps.every(step => !step.artifact));
});

test('production package fails closed on absent media or a subtitle mismatch', async () => {
  const noSound = { ...packageProject, scenes: packageProject.scenes.map(scene => ({ ...scene, soundCue: '' })) };
  const noSpeech = { ...packageProject, scenes: packageProject.scenes.map(scene => ({ ...scene, speechTurns: [], narration: '', dialogue: '' })) };
  for (const project of [noSound, noSpeech]) {
    const failed = await finishPackage(packageRun(project), project);
    assert.equal(failed.status, 'fehler');
    assert.ok(presentStudioAssets(failed, project).steps.every(step => !step.artifact));
  }
  const final = await finishPackage();
  const dependencies = new Map(final.steps.flatMap(step => step.artifact ? [[step.id, step.artifact] as const] : []));
  dependencies.set('subtitles', { format: 'srt', text: '1\n00:00:00,000 --> 00:00:08,000\nFalscher Text' });
  await assert.rejects(executeStudioTool('evolution.assets-check', { principalId: 'owner', project: packageProject, memories: [], dependencies }), /SRT stimmt nicht/);
});

test('closed package compiler binds the generated music to the requested audio format and refuses ambiguous chains', () => {
  const packageCommand = (steps: string[]) => 'Paket: ' + JSON.stringify(steps);
  const accepted = parseLocalStudioCommand(packageCommand(['Recherche: ["ZERO","Engine"]', 'Musik: 4 s Spannung', 'Audio: Ergebnis normalisieren mono 48000', 'Bild: alle png']));
  assert.equal(accepted.kind, 'package');
  if (accepted.kind !== 'package') assert.fail('Package expected');
  assert.deepEqual(accepted.steps.map(item => item.command.kind), ['research-set','music','audio','image']);
  assert.deepEqual(accepted.steps[2].command, { kind: 'audio', mono: true, exportRate: 48000, fromMusic: true });
  assert.ok(Object.isFrozen(accepted.steps));
  for (const invalid of [
    ['Musik: 4 s ruhig','Audio: normalisieren mono'],
    ['Audio: Ergebnis normalisieren','Bild: 1:1'],
    ['Musik: 4 s ruhig','Bild: 1:1','Audio: Ergebnis normalisieren'],
    ['JSON: 1','Suche: ZERO'], ['Bild: 1:1','Bild: 9:16'],
    ['Paket: ["JSON: 1","Bild: 1:1"]','Audio: normalisieren'],
    ['JSON: 1','https://example.test/execute'],
    ['Workflow: ["JSON: 1","Audio: normalisieren"]','Bild: 1:1'],
  ]) assert.throws(() => parseLocalStudioCommand(packageCommand(invalid)), /nicht unterstützt/);
  assert.throws(() => parseLocalStudioCommand('Audio: Ergebnis normalisieren'), /nicht unterstützt/);
  for (const invalid of ['Recherche: ["ZERO"]','Recherche: ["ZERO","zero"]','Recherche: ["a","b","c","d","e"]','Recherche: ["a",{"query":"b"}]','Workflow: ["Recherche: [\\"a\\",\\"b\\"]","JSON: 1"]']) {
    assert.throws(() => parseLocalStudioCommand(invalid), /nicht unterstützt/);
  }
});

test('combined text, research and real PCM package releases only final outputs with exact SHA-256 evidence', async () => {
  const { createHash } = await import('node:crypto');
  const sources = [createTextSource('data.json', '{"ZERO":"old"}'), createTextSource('notes.txt', 'ZERO Engine\nEngine test')];
  const original = JSON.stringify(sources), input = sineWav(), bytes = Buffer.from(await input.arrayBuffer());
  const workflow = 'Workflow: ' + JSON.stringify(['Ersetzen: 1\n["old","Engine"]','JSON: 1','Recherche: ["ZERO","Engine"]']);
  const command = 'Paket: ' + JSON.stringify([workflow, 'Audio: normalisieren mono 48000']);
  const result = await executeLocalStudioCommand(command, { sources, audio: input });
  assert.deepEqual(result.files.map(file => file.fileName), ['zero-s1.json','zero-recherchepaket.txt','zero-auftragsstand.json','zero-normalisiert.wav','zero-paketnachweis.json']);
  assert.match(await result.files[0].blob.text(), /"ZERO": "Engine"/);
  const research = await result.files[1].blob.text();
  assert.match(research, /F1: zero/); assert.match(research, /F2: engine/);
  assert.equal((research.match(/ZERO Engine/g) ?? []).length, 1, 'overlapping exact evidence appears once');
  assert.match(research, /\[S2:L1:C1-11\] Zeile \| F1, F2/);
  assert.doesNotMatch(research, /"old"/);
  const pcm = await readStudioPcmWav(result.files[3].blob);
  assert.equal(pcm.sampleRate, 48000); assert.equal(pcm.channels.length, 1); assert.equal(pcm.frames, 24000);
  const manifest = JSON.parse(await result.files.at(-1)!.blob.text());
  assert.equal(manifest.steps, 2); assert.equal(manifest.fusedMusicAudio, false);
  assert.deepEqual(manifest.files, await Promise.all(result.files.slice(0,-1).map(async file => ({ name: file.fileName, bytes: file.blob.size, type: file.blob.type, sha256: createHash('sha256').update(Buffer.from(await file.blob.arrayBuffer())).digest('hex') }))));
  assert.equal(JSON.stringify(sources), original); assert.deepEqual(Buffer.from(await input.arrayBuffer()), bytes);
  assert.equal(new Set(result.completed).size, result.completed.length);
});

test('package preflight, cancellation and failed later media never publish partial outputs', async () => {
  const sources = [createTextSource('x.json','{"ZERO":1}')];
  const cmd = 'Paket: ["JSON: 1","Audio: normalisieren mono"]';
  const progress: string[] = [];
  await assert.rejects(executeLocalStudioCommand(cmd,{sources},{onProgress: event => progress.push(event.current)}), /PCM16-WAV/);
  assert.equal(progress.length,1, 'missing medium rejected before text processing');
  await assert.rejects(executeLocalStudioCommand(cmd,{sources,audio:new Blob([new Uint8Array(100)],{type:'audio/wav'})}), /PCM16/);
  const abort = new AbortController();
  await assert.rejects(executeLocalStudioCommand(cmd,{sources,audio:sineWav()},{signal:abort.signal,onProgress: event => {
    if (event.current.startsWith('2/2')) abort.abort();
  }}), {name:'AbortError'});
  assert.equal((await executeLocalStudioCommand(cmd,{sources,audio:sineWav()})).files.length,3, 'lock released after failed or aborted package');
});

test('an already validated target-format WAV is reused byte-for-byte, changed target is processed', async () => {
  const first = await executeLocalStudioCommand('Audio: normalisieren mono 48000',{sources:[],audio:sineWav()});
  const blob = first.files[0].blob;
  const second = await executeLocalStudioCommand('Audio: normalisieren mono 48000',{sources:[],audio:blob});
  assert.equal(second.files[0].blob,blob);
  assert.match(second.summary,/bytegleich wiederverwendet/);
  assert.ok(second.completed.every(label => !label.includes('Spitzenpegel normalisieren')));
  const changed = await executeLocalStudioCommand('Audio: normalisieren mono 24000',{sources:[],audio:blob});
  assert.notEqual(changed.files[0].blob,blob);
  assert.equal((await readStudioPcmWav(changed.files[0].blob)).sampleRate,24000);
});

test('downloaded package is revalidated from its complete exact files without recreating the source or running tools', async () => {
  const result = await executeLocalStudioCommand('Paket: ["JSON: 1","Audio: normalisieren mono 48000"]', { sources: [createTextSource('in.json','{"a":1}')], audio:sineWav() });
  // Downloaded files may acquire generic MIME metadata on iOS. The manifest
  // never authorizes decoding outside the verified formats.
  const selection = result.files.map(file=>new File([file.blob],file.fileName,{type:'application/octet-stream'}));
  const restored = await verifyLocalStudioPackage([...selection].reverse());
  assert.match(restored.summary,/Keine Neuproduktion/);
  assert.match(restored.summary,/nicht Herkunft/);
  assert.deepEqual(restored.files.map(file=>file.fileName),result.files.map(file=>file.fileName));
  for(const [index,file] of restored.files.entries()) {
    assert.equal(file.blob.type,result.files[index].blob.type);
    assert.deepEqual(Buffer.from(await file.blob.arrayBuffer()),Buffer.from(await result.files[index].blob.arrayBuffer()));
  }
  assert.ok(restored.completed.every(label=>!/normalisieren|rendern|formatieren/.test(label)));
  const { LocalArtifactShelf } = await import('../src/zero/studio/localArtifactShelf.ts');
  const shelf = new LocalArtifactShelf();
  const wav = result.files.find(file=>file.blob.type==='audio/wav')!;
  const verifiedWav = restored.files.find(file=>file.blob.type==='audio/wav')!;
  const original = await shelf.publish({source:'brain',name:wav.fileName,blob:wav.blob});
  const reimported = await shelf.publish({source:'brain',name:verifiedWav.fileName,blob:verifiedWav.blob});
  assert.equal(reimported.reused,true); assert.equal(reimported.artifact,original.artifact);
  const adopted = shelf.read(reimported.artifact.id,'audio')!;
  const audioAgain = await executeLocalStudioCommand('Audio: normalisieren mono 48000',{sources:[],audio:adopted.blob});
  assert.equal(audioAgain.files[0].blob,wav.blob); assert.equal(shelf.snapshot().length,1);
  shelf.close();
  await assert.rejects(verifyLocalStudioPackage(selection.slice(1)),/unvollständiger/);
  await assert.rejects(verifyLocalStudioPackage([...selection,selection[0]]),/doppelte/);
  const tampered = [...selection];
  const data = new Uint8Array(await tampered[0].arrayBuffer()); data[0] ^= 1;
  tampered[0]=new File([data],tampered[0].name);
  await assert.rejects(verifyLocalStudioPackage(tampered),/verändert/);
  const abort = new AbortController();
  await assert.rejects(verifyLocalStudioPackage(selection,{signal:abort.signal,onProgress:progress=>{if(progress.completed.length===1) abort.abort()}}),{name:'AbortError'});
  assert.equal((await verifyLocalStudioPackage(selection)).files.length,selection.length);
});

test('an attacker-chosen manifest digest is not trusted as media validation or executable authority', async () => {
  const { createHash } = await import('node:crypto');
  const bytes = new Uint8Array(100);
  const entry = {name:'silent.wav',bytes:bytes.length,type:'audio/wav',sha256:createHash('sha256').update(bytes).digest('hex')};
  const payload = {version:1,kind:'zero-local-studio-package',steps:2,fusedMusicAudio:false,files:[entry]};
  const manifest = (value:unknown)=>new File([JSON.stringify(value)],'zero-paketnachweis.json');
  await assert.rejects(verifyLocalStudioPackage([manifest(payload),new File([bytes],entry.name)]),/PCM16/);
  await assert.rejects(verifyLocalStudioPackage([manifest({...payload,commands:['remote.publish']}),new File([bytes],entry.name)]),/Ungültiger Paketnachweis/);
  const executable={...entry,name:'payload.html',type:'text/html'};
  await assert.rejects(verifyLocalStudioPackage([manifest({...payload,files:[executable]}),new File([bytes],executable.name)]),/Ungültige/);
});


test('persistent delivery transfers real scheduler SRT and WAV, and reuses the same project-bound media copy', async () => {
  const completed = await finishPackage();
  const state = { automationRuns: [completed], projects: [packageProject], memories: [] };
  const summaries = listVerifiedStudioDeliveries(state, 'owner');
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0].files.map(file => file.format), ['srt', 'wav']);
  assert.doesNotMatch(JSON.stringify(summaries), /Der letzte Zug wartet|UklGR|checkpointDigest|"ownerId"|"text"/);
  const response = verifiedStudioDelivery(completed, packageProject, 'owner')!;
  assert.ok(response);
  const files = await materializeStudioDelivery(readStudioDeliveryList(JSON.parse(JSON.stringify(summaries)))[0], JSON.parse(JSON.stringify(response)));
  assert.match(await files[0].blob.text(), /Der letzte Zug wartet/);
  const wav = files[1];
  const pcm = await readStudioPcmWav(wav.blob);
  assert.equal(pcm.sampleRate, 16000);
  assert.ok(pcm.channels[0].some(value => Math.abs(value) > .001));
  for (const file of files) assert.equal(createHash('sha256').update(Buffer.from(await file.blob.arrayBuffer())).digest('hex'), file.sha256);
  const shelf = new LocalArtifactShelf();
  const first = await shelf.publish({ source: 'brain', name: wav.name, blob: wav.blob, deliveryOrigin: wav.origin });
  const repeated = await materializeStudioDelivery(summaries[0], response);
  const second = await shelf.publish({ source: 'brain', name: wav.name, blob: repeated[1].blob, deliveryOrigin: repeated[1].origin });
  assert.equal(first.reused, false); assert.equal(second.reused, true);
  assert.equal(first.artifact, second.artifact);
  assert.deepEqual(first.artifact.deliveryOrigin, wav.origin);
  assert.equal(shelf.snapshot().length, 1);
  const original = Buffer.from(await first.artifact.blob.arrayBuffer());
  const edited = await executeLocalStudioCommand('Audio: normalisieren mono 48000', { sources: [], audio: first.artifact.blob });
  const editedPcm = await readStudioPcmWav(edited.files[0].blob);
  assert.equal(editedPcm.sampleRate, 48000); assert.equal(editedPcm.channels.length, 1);
  assert.deepEqual(Buffer.from(await first.artifact.blob.arrayBuffer()), original);
  assert.equal(await advanceProjectReview(state, packageTime), undefined);
  assert.equal(prepareProjectReview([completed], packageProject, 'owner', 'repeat', packageTime, 'studio-assets-v1'), completed);
  shelf.close();
});

test('persistent delivery and package reuse fail closed for stale, foreign, partial and corrupted results', async () => {
  const completed = await finishPackage();
  const partial = await advancePackage(packageRun());
  const cancelled = cancelStudioRun(partial, 'owner', packageTime)!;
  const corrupt = structuredClone(completed);
  corrupt.steps.find(step => step.id === 'sfx')!.artifact!.text += 'AAAA';
  const variants = [partial, cancelled, corrupt, { ...completed, id: 'copied' },
    { ...completed, steps: completed.steps.map(step => step.id === 'verify' ? { ...step, failureCode: 'quality' as const } : step) }];
  for (const run of variants) assert.equal(verifiedStudioDelivery(run, packageProject, 'owner'), undefined);
  for (const project of [undefined, { ...packageProject, version: 8 }, { ...packageProject, updatedAt: '2026-12-10T12:01:00Z' }, { ...packageProject, ownerId: 'other' }]) {
    assert.equal(verifiedStudioDelivery(completed, project, 'owner'), undefined);
  }
  assert.equal(verifiedStudioDelivery(completed, packageProject, 'other'), undefined);
  assert.deepEqual(listVerifiedStudioDeliveries({ automationRuns: variants, projects: [packageProject], memories: [] }, 'owner'), []);
  assert.deepEqual(listVerifiedStudioDeliveries({ automationRuns: [completed], projects: [packageProject], memories: [] }, 'other'), []);
  assert.equal(prepareProjectReview([corrupt], packageProject, 'owner', 'new', packageTime, 'studio-assets-v1')?.id, 'new');
  assert.equal(prepareProjectReview([completed], { ...packageProject, version: 8 }, 'owner', 'new', packageTime, 'studio-assets-v1')?.id, 'new');
});

test('adaptive single-sound delivery admits a verified completed WAV but never a legacy or incomplete run', async () => {
  let run = prepareProjectReview([], packageProject, 'owner', 'single', packageTime, 'scene-sfx-v1')!;
  for (let i=0; i<5 && run.status !== 'abgeschlossen'; i++) run = await advancePackage(run);
  const delivery = verifiedStudioDelivery(run, packageProject, 'owner')!;
  assert.deepEqual(delivery.files.map(file => file.format), ['wav']);
  const summaries = listVerifiedStudioDeliveries({ automationRuns: [run], projects: [packageProject], memories: [] }, 'owner');
  const files = await materializeStudioDelivery(summaries[0], delivery);
  assert.equal((await readStudioPcmWav(files[0].blob)).sampleRate, 16000);
  assert.equal(verifiedStudioDelivery({ ...run, execution: { ...run.execution!, recoveryVersion: undefined } }, packageProject, 'owner'), undefined);
  assert.equal(verifiedStudioDelivery({ ...run, steps: run.steps.slice(1) }, packageProject, 'owner'), undefined);
});

function workspaceState(...runs: AutomationRun[]) {
  return { automationRuns: runs, projects: [packageProject], memories: [] };
}

test('workspace recovery preserves the original failed package, rebinds intact SRT and repairs only the damaged WAV branch', async () => {
  const saved = await advancePackage(await advancePackage(await advancePackage(packageRun())));
  const validWav = saved.steps.find(step => step.id === 'sfx')!.artifact!;
  const validSrt = saved.steps.find(step => step.id === 'subtitles')!;
  const corrupt = structuredClone(saved);
  corrupt.steps.find(step => step.id === 'sfx')!.artifact!.text += 'AAAA';
  const failed = await advancePackage(corrupt);
  assert.equal(failed.status, 'fehler');
  const before = structuredClone(failed), state = workspaceState(failed);
  const list = readStudioWorkspaceTasks(JSON.parse(JSON.stringify(listStudioWorkspaceTasks(state, 'owner'))));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].recovery, { retainedSteps: 4, remainingSteps: 2 });
  assert.doesNotMatch(JSON.stringify(list), /Der letzte Zug wartet|UklGR|checkpointDigest|knowledgeDigest|ownerId|"artifact"|"text"/);
  const recovery = controlStudioWorkspaceTask(state, 'owner', failed.id, list[0].revision, 'retry', 'repair-one', packageTime)!;
  assert.equal(recovery.runId, 'repair-one');
  assert.deepEqual(failed, before, 'input state is immutable');
  const original = recovery.automationRuns.find(run => run.id === failed.id)!;
  assert.deepEqual(original, { ...before, recoverySuccessorId: 'repair-one' });
  let resumed = recovery.automationRuns[0];
  assert.equal(resumed.recoverySourceId, failed.id);
  assert.equal(resumed.recoveryRetainedSteps, 4);
  assert.deepEqual(resumed.steps.filter(step => step.status === 'wartend').map(step => step.id), ['sfx', 'verify']);
  const retainedSrt = resumed.steps.find(step => step.id === 'subtitles')!;
  assert.deepEqual(retainedSrt.artifact, validSrt.artifact);
  assert.notEqual(retainedSrt.checkpointDigest, validSrt.checkpointDigest, 'bind to new run identity');
  assert.notEqual(retainedSrt.artifact, validSrt.artifact, 'no mutable alias');
  assert.equal(verifiedStudioDelivery(resumed, packageProject, 'owner'), undefined);
  assert.ok(presentStudioAssets(resumed, packageProject).steps.every(step => !step.artifact));
  const firstWave = (await advanceProjectReview(JSON.parse(JSON.stringify({ ...state, automationRuns: recovery.automationRuns })), packageTime))!;
  assert.equal(firstWave.status, 'läuft');
  assert.deepEqual(firstWave.steps.find(step => step.id === 'subtitles'), retainedSrt);
  assert.deepEqual(firstWave.steps.find(step => step.id === 'sfx')?.artifact, validWav);
  resumed = (await advanceProjectReview(JSON.parse(JSON.stringify(workspaceState(firstWave, original))), packageTime))!;
  assert.equal(resumed.status, 'abgeschlossen');
  assert.equal(hasVerifiedStudioAssets(resumed), true);
  assert.deepEqual(resumed.steps.find(step => step.id === 'subtitles'), retainedSrt);
  const delivered = verifiedStudioDelivery(resumed, packageProject, 'owner')!;
  const wav = (await materializeStudioDelivery(delivered, delivered)).find(file => file.format === 'wav')!;
  const shelf = new LocalArtifactShelf();
  const prepared = await shelf.prepareDeliveryAudio(wav);
  const again = await shelf.prepareDeliveryAudio(wav);
  assert.equal(again.reused, true); assert.equal(again.artifact, prepared.artifact);
  const pcm = await readStudioPcmWav(prepared.artifact.blob);
  assert.equal(pcm.sampleRate, 48000); assert.equal(pcm.channels.length, 1);
  assert.equal(prepared.artifact.deliveryOrigin?.derivation?.sourceSha256, wav.sha256);
  assert.equal(prepared.artifact.deliveryOrigin?.sha256, createHash('sha256').update(Buffer.from(await prepared.artifact.blob.arrayBuffer())).digest('hex'));
  assert.notEqual(prepared.artifact.deliveryOrigin?.sha256, wav.sha256);
  assert.equal(createHash('sha256').update(Buffer.from(await wav.blob.arrayBuffer())).digest('hex'), wav.sha256);
  assert.equal(prepareProjectReview([resumed, original], packageProject, 'owner', 'dedup', packageTime, 'studio-assets-v1'), resumed);
  assert.equal(listStudioWorkspaceTasks(workspaceState(resumed, original), 'owner').find(task => task.runId === original.id)?.recovery, undefined);
  assert.equal(controlStudioWorkspaceTask(workspaceState(resumed, original), 'owner', original.id, list[0].revision, 'retry', 'again', packageTime), undefined);
  shelf.close();
});

test('workspace controls require the exact status revision, owner and current project; recovery is once per chain', async () => {
  const initial = packageRun(), active = await advancePackage(initial);
  const initialView = listStudioWorkspaceTasks(workspaceState(initial), 'owner')[0];
  const view = listStudioWorkspaceTasks(workspaceState(active), 'owner')[0];
  assert.equal(view.canCancel, true); assert.equal(view.canResume, true);
  assert.notEqual(view.revision, initialView.revision);
  const state = workspaceState(active);
  const resume = controlStudioWorkspaceTask(state, 'owner', active.id, view.revision, 'resume', 'ignored', packageTime)!;
  assert.equal(resume.automationRuns, state.automationRuns, 'wake existing scheduler with no storage write or new run');
  assert.equal(resume.runId, active.id);
  assert.equal(controlStudioWorkspaceTask({ ...state, projects: [{ ...packageProject, version: 8 }] }, 'owner', active.id, view.revision, 'resume', 'ignored', packageTime), undefined);
  assert.equal(controlStudioWorkspaceTask(state, 'owner', active.id, initialView.revision, 'cancel', 'ignored', packageTime), undefined);
  assert.equal(controlStudioWorkspaceTask(state, 'foreign', active.id, view.revision, 'cancel', 'ignored', packageTime), undefined);
  assert.deepEqual(listStudioWorkspaceTasks(state, 'foreign'), []);
  const stopped = controlStudioWorkspaceTask(state, 'owner', active.id, view.revision, 'cancel', 'ignored', packageTime)!;
  assert.equal(stopped.runId, active.id); assert.equal(stopped.automationRuns[0].status, 'abgebrochen');
  assert.equal(active.status, 'läuft');
  const cancelled = workspaceState(...stopped.automationRuns), stoppedView = listStudioWorkspaceTasks(cancelled, 'owner')[0];
  assert.deepEqual(stoppedView.recovery, { retainedSteps: 2, remainingSteps: 4 });
  assert.equal(controlStudioWorkspaceTask({ ...cancelled, projects: [{ ...packageProject, version: 8 }] }, 'owner', active.id, stoppedView.revision, 'retry', 'new', packageTime), undefined);
  const full = { ...cancelled, automationRuns: [...cancelled.automationRuns, ...Array.from({ length: 8 }, (_, i) => ({ ...initial, id: `other-${i}`, execution: { ...initial.execution!, projectId: `other-${i}` } }))] };
  assert.equal(listStudioWorkspaceTasks(full, 'owner')[0].recovery, undefined);
  assert.equal(controlStudioWorkspaceTask(full, 'owner', active.id, stoppedView.revision, 'retry', 'new', packageTime), undefined);
  assert.equal(controlStudioWorkspaceTask(workspaceState(stopped.automationRuns[0], { ...initial, id: 'other-active' }), 'owner', active.id, stoppedView.revision, 'retry', 'new', packageTime), undefined);
  const retry = controlStudioWorkspaceTask(cancelled, 'owner', active.id, stoppedView.revision, 'retry', 'new', packageTime)!;
  assert.equal(retry.automationRuns[0].status, 'geplant');
  const retryView = listStudioWorkspaceTasks(workspaceState(...retry.automationRuns), 'owner')[0];
  const retryStop = controlStudioWorkspaceTask(workspaceState(...retry.automationRuns), 'owner', 'new', retryView.revision, 'cancel', 'ignored', packageTime)!;
  assert.ok(listStudioWorkspaceTasks(workspaceState(...retryStop.automationRuns), 'owner').every(task => !task.recovery));
  assert.equal(controlStudioWorkspaceTask(workspaceState(...retryStop.automationRuns), 'owner', active.id, stoppedView.revision, 'retry', 'again', packageTime), undefined);
});

test('workspace recovery keeps no suspect media after a failed joint quality gate and blocks deterministic unavailable inputs', async () => {
  const saved = await advancePackage(await advancePackage(await advancePackage(packageRun())));
  const failed = { ...saved, status: 'fehler' as const, finishedAt: packageTime, steps: saved.steps.map(step => step.id === 'verify'
    ? { ...step, status: 'fehler' as const, failureCode: 'quality' as const } : step) };
  const state = workspaceState(failed), view = listStudioWorkspaceTasks(state, 'owner')[0];
  assert.deepEqual(view.recovery, { retainedSteps: 3, remainingSteps: 3 });
  const recovery = controlStudioWorkspaceTask(state, 'owner', failed.id, view.revision, 'retry', 'quality-repair', packageTime)!;
  assert.ok(recovery.automationRuns[0].steps.every(step => !step.artifact && !step.checkpointDigest));
  assert.deepEqual(recovery.automationRuns[0].steps.filter(step => step.status === 'wartend').map(step => step.id), ['subtitles', 'sfx', 'verify']);
  assert.equal((await finishPackage(recovery.automationRuns[0])).status, 'abgeschlossen');
  const unavailable = { ...packageProject, scenes: packageProject.scenes.map(scene => ({ ...scene, soundCue: '' })) };
  const missing = await finishPackage(packageRun(unavailable), unavailable);
  assert.equal(missing.status, 'fehler');
  const missingState = { automationRuns: [missing], projects: [unavailable], memories: [] };
  const missingView = listStudioWorkspaceTasks(missingState, 'owner')[0];
  assert.equal(missingView.recovery, undefined);
  assert.equal(controlStudioWorkspaceTask(missingState, 'owner', missing.id, missingView.revision, 'retry', 'bad', packageTime), undefined);
  const forged = structuredClone(failed); forged.steps[0].module = 'remote.publish';
  assert.deepEqual(listStudioWorkspaceTasks(workspaceState(forged), 'owner'), []);
});

test('adaptive WAV recovery retains its intact sound but never exposes an unverified or stale artifact', async () => {
  let run = prepareProjectReview([], packageProject, 'owner', 'sound-workspace', packageTime, 'scene-sfx-v1')!;
  for (let i=0; i<3; i++) run = (await advanceProjectReview(workspaceState(run), packageTime))!;
  assert.equal(run.status, 'läuft');
  const sound = run.steps.find(step => step.id === 'sfx')!;
  assert.equal(sound.artifact?.format, 'wav');
  assert.ok(presentAdaptiveSceneSound(run, packageProject).steps.every(step => !step.artifact));
  const stopped = cancelStudioRun(run, 'owner', packageTime)!;
  const view = listStudioWorkspaceTasks(workspaceState(stopped), 'owner')[0];
  assert.deepEqual(view.recovery, { retainedSteps: 3, remainingSteps: 1 });
  const recovery = controlStudioWorkspaceTask(workspaceState(stopped), 'owner', run.id, view.revision, 'retry', 'sound-retry', packageTime)!;
  const child = recovery.automationRuns[0];
  assert.equal(child.steps.find(step => step.id === 'sfx')!.artifact!.text, sound.artifact!.text);
  assert.notEqual(child.steps.find(step => step.id === 'sfx')!.checkpointDigest, sound.checkpointDigest);
  assert.ok(presentAdaptiveSceneSound(child, packageProject).steps.every(step => !step.artifact));
  const done = (await advanceProjectReview(workspaceState(...recovery.automationRuns), packageTime))!;
  assert.equal(done.status, 'abgeschlossen');
  assert.equal(presentAdaptiveSceneSound(done, packageProject), done);
  const stale = presentAdaptiveSceneSound(done, { ...packageProject, version: 8 });
  assert.equal(stale.status, 'fehler'); assert.ok(stale.steps.every(step => !step.artifact));
});

test('a stale saved scheduler wave cannot replace a cancelled original or its authorized recovery successor', { timeout: 5000 }, async () => {
  const initial = await advancePackage(await advancePackage(packageRun()));
  let durable = workspaceState(initial);
  let injectedConflict = false, finish!: () => void, fail!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  const conflict = new Error('revision changed');
  const wake = createProjectReviewScheduler({
    load: async () => structuredClone(durable),
    save: async candidate => {
      if (!injectedConflict) {
        injectedConflict = true;
        const view = listStudioWorkspaceTasks(durable, 'owner')[0];
        const cancel = controlStudioWorkspaceTask(durable, 'owner', initial.id, view.revision, 'cancel', 'ignored', packageTime)!;
        durable = { ...durable, automationRuns: cancel.automationRuns };
        const stopped = listStudioWorkspaceTasks(durable, 'owner')[0];
        const retry = controlStudioWorkspaceTask(durable, 'owner', initial.id, stopped.revision, 'retry', 'concurrent-recovery', packageTime)!;
        durable = { ...durable, automationRuns: retry.automationRuns };
        throw conflict;
      }
      durable = structuredClone(candidate);
      if (durable.automationRuns.find(run => run.id === 'concurrent-recovery')?.status === 'abgeschlossen') finish();
    },
    isConflict: error => error === conflict,
    onError: fail,
  });
  wake(); await done;
  assert.equal(injectedConflict, true);
  assert.equal(durable.automationRuns.find(run => run.id === initial.id)?.status, 'abgebrochen');
  const recovered = durable.automationRuns.find(run => run.id === 'concurrent-recovery')!;
  assert.equal(recovered.status, 'abgeschlossen'); assert.equal(hasVerifiedStudioAssets(recovered), true);
  assert.equal(recovered.recoverySourceId, initial.id);
  assert.equal(recovered.recoveryRetainedSteps, 4);
  assert.equal(listVerifiedStudioDeliveries(durable, 'owner').length, 1);
});


test('explicit repair command uses real quality processing and refuses unsafe downmix without falling back', async () => {
  const sampleRate = 16000, frames = 8000;
  const tone = Float32Array.from({ length: frames }, (_, i) => .18 + .2 * Math.sin(i * 2 * Math.PI * 220 / sampleRate));
  const audio = audioBufferToWavBlob({length: frames, numberOfChannels: 1, sampleRate, getChannelData: () => tone});
  assert.deepEqual(parseLocalStudioCommand('Audio: reparieren mono 48000'), { kind: 'audio', mono: true, exportRate: 48000, repair: true });
  const result = await executeLocalStudioCommand('Paket: ["Audio: reparieren mono 48000","Suche: ZERO"]', {audio, sources:[createTextSource('notes.txt','ZERO')]});
  const file = result.files.find(file => file.fileName === 'zero-qualitaetskopie.wav')!;
  const pcm = await readStudioPcmWav(file.blob);
  assert.equal(pcm.sampleRate, 48000); assert.equal(pcm.channels.length,1);
  assert.ok(Math.abs(pcm.channels[0].reduce((a,b)=>a+b,0)/pcm.frames)<.0001);
  const repeat = await executeLocalStudioCommand('Audio: reparieren mono 48000', {...empty, audio:file.blob});
  assert.equal(repeat.files[0].blob,file.blob); assert.match(repeat.summary,/Bytegleich wiederverwendet/);
  const left = tone.map(value=>value-.18), right = left.map(value=>-value);
  const opposite = audioBufferToWavBlob({length:frames,numberOfChannels:2,sampleRate,getChannelData: ch=>ch===0?left:right});
  await assert.rejects(executeLocalStudioCommand('Audio: reparieren mono 48000', {...empty,audio:opposite}),/auslöschen/);
  assert.throws(() => parseLocalStudioCommand('Audio: reparieren cloud'), /nicht unterstützt/);
});

test('server production quality gate confirms all seven original SFX formats and rejects saturated or wrong geometry', async () => {
  const input = { principalId:'owner', project:packageProject, memories:[] };
  for (const soundCue of ['Klopfen','Vibration','Türklinke','Schritte','Herzschlag','Donner','Türknall']) {
    const project = {...packageProject,scenes:[{...packageProject.scenes[0], soundCue}]};
    const {artifact}=await executeStudioTool('audio.scene-sfx',{...input,project});
    await executeStudioTool('evolution.wav-check',{...input,project,dependencies:new Map([['sfx',artifact!]])});
  }
  const valid = await executeStudioTool('audio.scene-sfx',input);
  const saturated = Buffer.from(valid.artifact!.text,'base64'); saturated.writeInt16LE(32767,44);
  const wrongRate = Buffer.from(valid.artifact!.text,'base64'); wrongRate.writeUInt32LE(24000,24);wrongRate.writeUInt32LE(48000,28);
  for (const bytes of [saturated,wrongRate]) {
    await assert.rejects(executeStudioTool('evolution.wav-check',{...input,dependencies:new Map([['sfx',{format:'wav',text:bytes.toString('base64')} ]])}),/WAV-Signal/);
  }
  assert.equal(validStudioArtifact({format:'srt',text:'1\n00:00:00,000 --> 00:00:00,000\nZERO'}),false);
});


test('strict studio SRT quality gate accepts actual generated cues and rejects ambiguous or invalid times', () => {
  const fps=24;
  const long='Ein langer Sprechertext muss vollstaendig dargestellt werden, auch wenn mehrere Untertitel notwendig sind.';
  const cues = buildVideoSubtitleCues([{subtitleText:long},{subtitleText:'Neue Szene'}],[{frameCount:240},{frameCount:48}], fps);
  const text = videoSubtitlesToSrt(cues, fps);
  assert.deepEqual(inspectStudioSrt(text), { cues: cues.flat().length, endMs: 12000 });
  assert.deepEqual(inspectStudioSrt(text.replace(/\n/g,'\r\n')+'\r\n'), inspectStudioSrt(text));
  const first = '1\n00:00:00,000 --> 00:00:01,000\nZERO';
  for (const bad of [first.replace('00:00:01','00:00:00'), first.replace('00:00:01','00:60:01'), first.replace('00:00:01','00:20:01'),
    first+'\n\n3\n00:00:01,000 --> 00:00:02,000\nA', first+'\n\n2\n00:00:00,900 --> 00:00:02,000\nA',
    first+'\n2\n00:00:01,000 --> 00:00:02,000\nA', first.replace('ZERO',' '), first.replace('ZERO','A\u0000B')]) {
    assert.throws(() => inspectStudioSrt(bad), /SRT-Nummerierung/);
  }
});

test('legacy sound artifacts cannot bypass the current delivery quality gate', async () => {
  let run = prepareProjectReview([], packageProject, 'owner', 'legacy-sound', packageTime, 'scene-sfx-v1')!;
  for (let i=0; i<5 && run.status !== 'abgeschlossen'; i++) run = await advancePackage(run);
  assert.equal(run.status, 'abgeschlossen');
  const legacy = { ...run, execution: { ...run.execution!, recoveryVersion: undefined } };
  const presented = presentAdaptiveSceneSound(legacy, packageProject);
  assert.equal(presented.status, 'fehler');
  assert.ok(presented.steps.every(step => !step.artifact));
  assert.ok(legacy.steps.some(step => step.artifact));
});
