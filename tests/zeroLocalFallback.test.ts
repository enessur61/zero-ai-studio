import assert from 'node:assert/strict';
import { chooseAutomaticChatRuntime, reusableLocalChatHistory } from '../lib/zeroChatRuntime.ts';

const unused = () => assert.fail('This runtime was not eligible for the request.');
const quick = { prompt: 'Hallo', webSearch: false, projectContext: false };
const native = { ok: true, modelId: 'apple-foundation-model', available: true, readyForGerman: true };

assert.equal(await chooseAutomaticChatRuntime({
  ...quick, loadedWebGpu: () => true, probeNative: unused, probeCoding: unused,
}), 'webgpu');
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, loadedWebGpu: () => false, probeNative: async () => native, probeCoding: unused,
}), 'apple-native');
// The browser may throw while checking a preloaded WebGPU model. That is
// preflight, not a submitted provider job: fall back to another verified route.
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, loadedWebGpu: () => { throw new Error('WebGPU device lost before inference'); },
  probeNative: async () => native, probeCoding: unused,
}), 'apple-native');
assert.equal(await chooseAutomaticChatRuntime({
  ...quick, loadedWebGpu: () => { throw new Error('WebGPU unavailable'); },
  probeNative: async () => undefined, probeCoding: unused,
}), 'server');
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
const projectLookup = { ...quick, prompt: 'Welche Farbe hat der Mantel?', projectContext: true, projectMemory: true, loadedWebGpu: unused, probeCoding: unused };
assert.equal(await chooseAutomaticChatRuntime({ ...projectLookup, probeNative: async () => ({ ...native, contextSize: 4096 }) }), 'apple-native');
assert.equal(await chooseAutomaticChatRuntime({ ...projectLookup, probeNative: async () => ({ ...native, contextSize: 1024 }) }), 'server');
assert.equal(await chooseAutomaticChatRuntime({ ...projectLookup, probeNative: async () => native }), 'server');
assert.equal(await chooseAutomaticChatRuntime({ ...projectLookup, prompt: 'Prüfe den Quellcode', probeNative: unused }), 'server');
assert.equal(await chooseAutomaticChatRuntime({ ...projectLookup, webSearch: true, probeNative: unused }), 'server');
assert.deepEqual(reusableLocalChatHistory([
  { id: 'public' }, { id: 'foreign-project', projectId: 'other' }, { id: 'granted-note', projectId: 'p', memoryContextUsed: true },
  { id: 'unrelated', projectId: 'p' },
], 'p').map(message => message.id), ['unrelated']);
console.log('AUTO runtime routing passed: exact installed WebGPU, fresh native proof, guarded Coding route and preserved web/project capability.');
