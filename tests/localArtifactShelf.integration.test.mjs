import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { LocalArtifactShelf } from '../src/zero/studio/localArtifactShelf.ts';
import { createKernelTasks, reduceKernelTasks } from '../src/zero/kernel/taskRegistry.ts';

test('explicit local share, navigation, assistant adoption, task center and session close', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const initialFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw Error('unexpected network request'); };
  const { createElement, useState, useCallback, useReducer, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { StudioFusionProvider, ShareLocalArtifact, LocalArtifactShelfPanel } = await import('../src/zero/workspace/StudioFusion.tsx');
  const { LocalStudioAssistant } = await import('../components/LocalStudioAssistant.tsx');
  const { TaskCenter } = await import('../src/zero/workspace/TaskCenter.tsx');
  const frames = 8000, sampleRate = 16000;
  const samples = Float32Array.from({ length: frames }, (_, i) => .2 * Math.sin(i * 2 * Math.PI * 220 / sampleRate));
  const blob = audioBufferToWavBlob({ length: frames, sampleRate, numberOfChannels: 1, getChannelData: () => samples });
  const shelf = new LocalArtifactShelf();
  const root = createRoot(document.getElementById('root'));
  function Harness() {
    const [studio, navigate] = useState('music');
    const [tasks, dispatch] = useReducer(reduceKernelTasks, undefined, () => createKernelTasks());
    const reportTask = useCallback(task => dispatch({ type: 'report', source: 'local', task }), []);
    return createElement(StudioFusionProvider, { shelf, reportTask },
      createElement(TaskCenter, { tasks, onOpen: () => navigate('brain') }),
      createElement(LocalArtifactShelfPanel, { onOpen: navigate }),
      studio === 'music'
        ? createElement(ShareLocalArtifact, { source: 'music', name: 'music.wav', blob })
        : createElement(LocalStudioAssistant, { initialCommand: 'Audio: normalisieren mono' }));
  }
  const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.includes(text));
  const settle = async predicate => {
    for (let i = 0; i < 40 && !predicate(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.ok(predicate(), document.body.textContent);
  };
  try {
    await act(async () => root.render(createElement(Harness)));
    assert.equal(shelf.snapshot().length, 0);
    await act(async () => button('Für andere Studios lokal freigeben').click());
    await settle(() => shelf.snapshot().length === 1);
    await act(async () => button('ZERO Brain öffnen').click());
    assert.ok(document.querySelector('[aria-label="ZERO lokaler Assistent"]'));
    const picker = document.querySelector('[aria-label="Freigegebene WAV"]');
    assert.equal(picker.value, '');
    assert.equal(button('Lokal übernehmen').disabled, true);
    await act(async () => { picker.value = shelf.snapshot()[0].id; picker.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    await act(async () => button('Lokal übernehmen').click());
    assert.equal(shelf.snapshot().length, 1);
    await act(async () => button('Lokal ausführen').click());
    await settle(() => Boolean(document.querySelector('[aria-label="Lokales Auftragsergebnis"]')));
    assert.match(document.querySelector('[aria-label="ZERO TASK CENTER"]').textContent, /Lokale Studio-Werkzeuge · Bereit/);
    await act(async () => button('Für andere Studios lokal freigeben').click());
    await settle(() => shelf.snapshot().length === 2);
    assert.equal(requests, 0);
    await act(async () => shelf.close());
    assert.equal(shelf.snapshot().length, 0);
    assert.equal(document.querySelector('[aria-label="ZERO lokaler Assistent"]'), null);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = initialFetch;
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  }
});
