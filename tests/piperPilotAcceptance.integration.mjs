import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { spokenGermanText } from '../lib/sceneSpeech.ts';
import { isPiperWorkerHealthPayload } from '../server/piperWorkerHealth.ts';

// Offline acceptance of captures from the authenticated ZERO API. No request,
// credential retrieval, migration, worker activation or provider call is made here.
const maxBytes = 20 * 1024 * 1024;
export function pilotSpeechRequest() {
  const draft = buildOfflineFilmDraft({ idea: 'PROJECT ZERO – DIE NACHRICHT', genre: 'Mystery', targetDurationSec: 80 });
  const scene = draft.scenes[0];
  return { path: '/api/audio/tts/piper', method: 'POST', body: { text: spokenGermanText(scene.narrationText), speed: 0.96 }, sceneDurationSec: scene.durationSec };
}

export function inspectPilotWav(bytes) {
  assert.ok(Buffer.isBuffer(bytes) && bytes.length >= 44 && bytes.length <= maxBytes, 'Invalid WAV size');
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, 'Incomplete RIFF payload');
  let fmt, pcm;
  for (let at = 12; at < bytes.length;) {
    assert.ok(at + 8 <= bytes.length, 'Incomplete WAV chunk');
    const kind = bytes.toString('ascii', at, at + 4), size = bytes.readUInt32LE(at + 4);
    const end = at + 8 + size, next = end + (size & 1);
    assert.ok(next <= bytes.length, 'Incomplete WAV chunk data');
    if (kind === 'fmt ') { assert.ok(!fmt && size >= 16); fmt = bytes.subarray(at + 8, end); }
    if (kind === 'data') { assert.ok(!pcm); pcm = bytes.subarray(at + 8, end); }
    at = next;
  }
  assert.ok(fmt && pcm && pcm.length % 2 === 0 && pcm.length > 0);
  assert.equal(fmt.readUInt16LE(0), 1, 'Expected integer PCM');
  assert.equal(fmt.readUInt16LE(2), 1, 'Expected mono voice');
  assert.equal(fmt.readUInt32LE(4), 22050, 'Expected pinned sample rate');
  assert.equal(fmt.readUInt32LE(8), 44100);
  assert.equal(fmt.readUInt16LE(12), 2);
  assert.equal(fmt.readUInt16LE(14), 16);
  let energy = 0, peak = 0, active = 0, fullScale = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    const s = pcm.readInt16LE(i) / 32768;
    energy += s * s;
    peak = Math.max(peak, Math.abs(s));
    if (Math.abs(s) > 0.002) active++;
    if (s === -1 || s === 32767 / 32768) fullScale++;
  }
  const frames = pcm.length / 2;
  assert.ok(frames >= 22050 && active >= 5513, 'No substantial voice signal');
  return { sampleRate: 22050, durationSec: frames / 22050, activeSec: active / 22050,
    peak, rms: Math.sqrt(energy / frames), fullScaleSamples: fullScale,
    sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function acceptPilotVoice(health, response) {
  assert.ok(isPiperWorkerHealthPayload(health), 'Piper health/revision does not match the studio');
  assert.equal(health.voice_loaded, true, 'Worker must have loaded the real model');
  assert.deepEqual(health.active_execution_providers, ['CPUExecutionProvider']);
  assert.equal(response.modelUsed, 'Piper ONNX · de_DE-thorsten_cc0-medium (eigener ZERO-Worker)');
  assert.equal(response.voice, 'Thorsten · Deutsch');
  assert.equal(response.costEur, 0);
  assert.equal(response.paidFallback, false);
  assert.ok(typeof response.resourceReservation === 'string' && response.resourceReservation.length > 0);
  const prefix = 'data:audio/wav;base64,';
  assert.ok(typeof response.audioDataUrl === 'string' && response.audioDataUrl.startsWith(prefix));
  const encoded = response.audioDataUrl.slice(prefix.length);
  assert.ok(encoded.length <= Math.ceil(maxBytes / 3) * 4);
  assert.match(encoded, /^[A-Za-z0-9+/]+={0,2}$/);
  const bytes = Buffer.from(encoded, 'base64');
  assert.equal(bytes.toString('base64'), encoded, 'Noncanonical or truncated base64');
  const metrics = inspectPilotWav(bytes);
  return { bytes, metrics: { ...metrics, originalSceneDurationSec: pilotSpeechRequest().sceneDurationSec,
    fitsOriginalScene: metrics.durationSec <= pilotSpeechRequest().sceneDurationSec,
    audioPlaybackVerified: false, provenance: 'captured API and worker metadata; listening and source authenticity require the actual authorized run' } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, first, second, output] = process.argv.slice(2);
  if (mode === '--plan') console.log(JSON.stringify(pilotSpeechRequest(), null, 2));
  else if (mode === '--inspect-wav') console.log(JSON.stringify(inspectPilotWav(readFileSync(first)), null, 2));
  else if (mode === '--validate') {
    assert.ok(first && second && output, 'Provide captured post-synthesis health JSON, actual studio response JSON and new local WAV path.');
    const { bytes, metrics } = acceptPilotVoice(JSON.parse(readFileSync(first, 'utf8')), JSON.parse(readFileSync(second, 'utf8')));
    writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify(metrics, null, 2));
  } else throw Error('Expected --plan, --inspect-wav or --validate. No network mode.');
}
