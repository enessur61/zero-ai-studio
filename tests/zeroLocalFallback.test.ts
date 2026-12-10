import assert from 'node:assert/strict';
import { chooseAutomaticChatRuntime } from '../lib/zeroChatRuntime.ts';

const unused = () => assert.fail('This runtime was not eligible for the request.');
const quick = { prompt: 'Hallo', webSearch: false, projectContext: false };
const native = { ok: true, modelId: 'apple-foundation-model', available: true, readyForGerman: true };

assert.equal(await chooseAutomaticChatRuntime({
  ...quick, loadedWebGpu: () => true, probeNative: unused, probeCoding: unused,
}), 'webgpu');
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, loadedWebGpu: () => false, probeNative: async () => native, probeCoding: unused,
}), 'apple-native');
for (const evidence of [undefined, { ...native, available: false }, { ...native, readyForGerman: false },
  { ...native, modelId: 'incorrect' }, { ...native, ok: false }]) {
  assert.equal(await chooseAutomaticChatRuntime({
    ...quick, loadedWebGpu: () => false, probeNative: async () => evidence, probeCoding: unused,
  }), 'server');
}
for (const context of [{ webSearch: true }, { projectContext: true }]) {
  assert.equal(await chooseAutomaticChatRuntime({
    ...quick, ...context, loadedWebGpu: unused, probeNative: unused, probeCoding: unused,
  }), 'server');
}
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, prompt: 'Bitte debugge TypeScript.', loadedWebGpu: unused, probeNative: unused, probeCoding: async () => true,
}), 'opencode');
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, prompt: 'Bitte debugge TypeScript.', loadedWebGpu: unused, probeNative: unused,
  probeCoding: async () => { throw new Error('readiness timed out'); },
}), 'server');
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, prompt: 'Erkläre eine komplizierte Analyse.', loadedWebGpu: unused, probeNative: unused, probeCoding: unused,
}), 'server');
console.log('AUTO runtime routing passed: exact installed WebGPU, fresh native proof, guarded Coding route and preserved web/project capability.');
