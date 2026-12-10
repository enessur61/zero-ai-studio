import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCAL_COMMAND_EXAMPLES, parseLocalStudioCommand, localCommandHandoff } from '../src/zero/intelligence/localStudioCommand.ts';
import { executeLocalStudioCommand } from '../src/zero/studio/localStudioAssistant.ts';
import { createTextSource } from '../src/zero/studio/localTextWorkbench.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { readStudioPcmWav } from '../lib/localAudioEditor.ts';

const empty = { sources: [] };
function sineWav(): Blob {
  const sampleRate = 16000, frames = 8000;
  const left = Float32Array.from({ length: frames }, (_, i) => .18 * Math.sin(i * 2 * Math.PI * 440 / sampleRate));
  const right = Float32Array.from({ length: frames }, (_, i) => .12 * Math.sin(i * 2 * Math.PI * 440 / sampleRate));
  return audioBufferToWavBlob({ length: frames, sampleRate, numberOfChannels: 2, getChannelData: ch => ch === 0 ? left : right });
}

test('closed command grammar admits all example paths and both supported languages', () => {
  assert.deepEqual(LOCAL_COMMAND_EXAMPLES.map(example => parseLocalStudioCommand(example).kind), ['research', 'json', 'replace', 'music', 'audio', 'image']);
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
