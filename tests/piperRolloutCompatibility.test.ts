import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPiperTtsHandler, type PiperTtsHandlerDependencies, type PiperCachedResult } from '../server/piperTtsHandler.ts';
import { isPiperWorkerHealthPayload, isPiperWorkerReplayHealthPayload, PIPER_WORKER_HEALTH_EXPECTED as e } from '../server/piperWorkerHealth.ts';

const legacyHealth = {
  ok: true, auth_configured: true, engine: e.engine, model_id: e.modelId,
  voice: e.modelId, engine_version: e.engineVersion, model_revision: e.modelRevision,
  voice_revision: e.voiceRevision, engine_license: e.engineLicense,
  voice_dataset_license: e.voiceDatasetLicense, voice_training_base: e.voiceTrainingBase,
  model_sha256: e.modelSha256, cost_eur: 0, paid_fallback: false, commercial_use_confirmed: false,
};
const replayHealth = { ...legacyHealth, idempotency_protocol: 'sqlite-v1' };
const approved = { ZERO_PIPER_WORKER_REPLAY_PERSISTENCE_CONFIRMED: 'true' };

test('current legacy health admits fresh jobs but never permits remote recovery', () => {
  assert.equal(isPiperWorkerHealthPayload(legacyHealth), true);
  assert.equal(isPiperWorkerReplayHealthPayload(legacyHealth, approved), false);
  assert.equal(isPiperWorkerReplayHealthPayload(replayHealth, {}), false);
  assert.equal(isPiperWorkerReplayHealthPayload(replayHealth, approved), true);
  assert.equal(isPiperWorkerReplayHealthPayload({...replayHealth, cost_eur: 1}, approved), false);
  assert.equal(isPiperWorkerReplayHealthPayload({...replayHealth, voice_revision: 'wrong'}, approved), false);
});

// A protocol fixture only: actual PCM WAV bytes can exercise transport validation,
// but neither synthetic samples nor imported eSpeak audio demonstrate Piper inference.
function wavFixture(): Buffer {
  const b = Buffer.alloc(52);
  b.write('RIFF', 0); b.writeUInt32LE(44, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(22050, 24); b.writeUInt32LE(44100, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(8, 40);
  return b;
}
function harness(health: unknown, env: Record<string,string|undefined>, duplicate = false) {
  let cached: PiperCachedResult | null = null;
  const calls = { synthesis: 0, purposes: [] as string[], settled: [] as string[] };
  const deps: PiperTtsHandlerDependencies = {
    getPrincipal: () => ({ id: 'zero-test' }),
    getWorker: () => ({ baseUrl: new URL('http://127.0.0.1:8000'), headers: {} }),
    reserve: async () => ({ reservationId: 'test-reservation', status: 'reserved', duplicate }),
    getCached: async () => cached,
    saveCached: async (_principal, _id, payload) => { cached = payload; },
    settle: async (_principal, _id, outcome) => { calls.settled.push(outcome); },
    verifyHealth: async (_worker, purpose) => {
      calls.purposes.push(purpose ?? 'fresh');
      return purpose === 'replay' ? isPiperWorkerReplayHealthPayload(health, env) : isPiperWorkerHealthPayload(health);
    },
    synthesize: async () => { calls.synthesis++; return new Response(wavFixture(), { status: 200 }); },
    readBody: async response => Buffer.from(await response.arrayBuffer()),
  };
  const handler = createPiperTtsHandler(deps);
  return { calls, setCached: (value: PiperCachedResult) => { cached = value; }, run: () => new Promise<{status:number;payload:any}>((resolve,reject) => {
    let status = 200;
    const res = { status(code:number) { status=code;return this; }, json(payload:unknown) { resolve({status,payload}); return this; } };
    handler({ body:{text:'Zwei Uhr dreizehn.', speed: 1}, get:()=> 'test-key-0001' } as never, res as never, reject);
  }) };
}

test('fresh request to currently deployed Piper contract remains usable', async () => {
  const h=harness(legacyHealth, {});const r=await h.run();
  assert.equal(r.status,200);assert.equal(h.calls.synthesis,1);
  assert.deepEqual(h.calls.purposes,['fresh']);assert.deepEqual(h.calls.settled,['completed']);
});
test('legacy duplicate polls without a second synthesis or quota release', async () => {
  const h=harness(legacyHealth, approved, true);
  for(let i=0;i<3;i++){const r=await h.run();assert.equal(r.status,202);assert.equal(r.payload.status,'processing');}
  assert.equal(h.calls.synthesis,0);assert.deepEqual(h.calls.settled,[]);
  assert.deepEqual(h.calls.purposes,['replay','replay','replay']);
  const cached: PiperCachedResult={ audioDataUrl:'data:audio/wav;base64,'+wavFixture().toString('base64'),modelUsed:'Piper',voice:'Thorsten',costEur:0,paidFallback:false,resourceReservation:'test-reservation' };
  h.setCached(cached);const r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.payload,cached);
  assert.equal(h.calls.synthesis,0);
});
test('new journal without confirmed persistence still avoids replay', async () => {
  const h=harness(replayHealth, {}, true);assert.equal((await h.run()).status,202);assert.equal(h.calls.synthesis,0);
});
test('explicitly verified journal preserves recovery', async () => {
  const h=harness(replayHealth, approved, true);assert.equal((await h.run()).status,200);assert.equal(h.calls.synthesis,1);assert.deepEqual(h.calls.purposes,['replay']);
});
