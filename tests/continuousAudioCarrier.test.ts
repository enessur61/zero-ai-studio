import assert from 'node:assert/strict';
import { createContinuousAudioCarrier } from '../lib/continuousAudioCarrier.ts';

function fixture(fail: 'gain' | 'connect' | 'start' | null = null) {
  const events: string[] = [];
  const destination = {} as AudioNode;
  const gain = { gain: { value: 1 }, connect: (node: AudioNode) => { assert.equal(node, destination); events.push('gain-connect'); if (fail === 'connect') throw Error('connect failed'); }, disconnect: () => events.push('gain-disconnect') };
  const oscillator = { connect: (node: unknown) => { assert.equal(node, gain); events.push('osc-connect'); return gain; }, start: () => { events.push('start'); if (fail === 'start') throw Error('start failed'); }, stop: () => events.push('stop'), disconnect: () => events.push('osc-disconnect') };
  const context = { createOscillator: () => oscillator, createGain: () => { if (fail === 'gain') throw Error('gain failed'); return gain; } } as unknown as AudioContext;
  return { context, destination, events, gain };
}
const valid = fixture();
const carrier = createContinuousAudioCarrier(valid.context, valid.destination);
assert.equal(valid.gain.gain.value, 0);
assert.deepEqual(valid.events, ['osc-connect', 'gain-connect', 'start']);
carrier.dispose(); carrier.dispose();
assert.deepEqual(valid.events, ['osc-connect', 'gain-connect', 'start', 'stop', 'osc-disconnect', 'gain-disconnect']);
for (const mode of ['gain', 'connect', 'start'] as const) {
  const failure = fixture(mode);
  assert.throws(() => createContinuousAudioCarrier(failure.context, failure.destination), /failed/);
  assert.equal(failure.events.filter(event => event === 'osc-disconnect').length, 1);
  assert.equal(failure.events.filter(event => event === 'gain-disconnect').length, mode === 'gain' ? 0 : 1);
  assert.equal(failure.events.includes('stop'), false);
}
console.log('continuousAudioCarrier: zero gain, destination routing, single cleanup and partial setup failure passed');
