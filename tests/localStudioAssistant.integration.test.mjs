import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('local assistant only executes explicit commands and clears results before another run or unmount', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT, fetch: globalThis.fetch };
  let requests = 0;
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async () => { requests++; throw new Error('Unexpected request'); } });
  let root, act;
  try {
    const react = await import('react'); act = react.act;
    const { createRoot } = await import('react-dom/client');
    const { LocalStudioAssistant } = await import('../components/LocalStudioAssistant.tsx');
    root = createRoot(document.getElementById('root'));
    await act(async () => root.render(react.createElement(LocalStudioAssistant, { initialCommand: 'JSON: 1' })));
    const result = () => document.querySelector('[aria-label="Lokales Auftragsergebnis"]');
    const button = text => Array.from(document.querySelectorAll('button')).find(item => item.textContent === text);
    assert.equal(result(), null, 'handoff is an unexecuted draft');
    const input = document.querySelector('[aria-label="Lokale Textquellen"]');
    const file = new File(['{"value":900719925474099312345}'], 'original.json');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new dom.window.Event('change', { bubbles: true })));
    assert.equal(result(), null);
    await act(async () => button('Lokal ausführen').click());
    assert.match(result().querySelector('pre').textContent, /900719925474099312345/);
    assert.match(result().textContent, /zero-formatiert.json/);
    await act(async () => button('Suche: ZERO Engine').click());
    assert.equal(result(), null, 'editing the command invalidates output');
    await act(async () => button('Lokal ausführen').click());
    assert.match(result().querySelector('pre').textContent, /Keine Treffer/);
    await act(async () => button('Lokale Daten leeren').click());
    assert.equal(result(), null);
    assert.equal(document.querySelector('textarea').value, '');
    assert.equal(requests, 0);
  } finally {
    if (root) await act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('downloaded local package restores through the explicit selection, never automatically runs its old commands', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT, fetch: globalThis.fetch };
  let requests=0;
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true,fetch:async()=>{requests++;throw Error('Unexpected request')}});
  const {createElement,act}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {LocalStudioAssistant}=await import('../components/LocalStudioAssistant.tsx');
  const {executeLocalStudioCommand}=await import('../src/zero/studio/localStudioAssistant.ts');
  const {createTextSource}=await import('../src/zero/studio/localTextWorkbench.ts');
  const {audioBufferToWavBlob}=await import('../lib/localAudioSynth.ts');
  const frames=8000,sampleRate=16000;
  const audio=audioBufferToWavBlob({length:frames,sampleRate,numberOfChannels:1,getChannelData:()=>Float32Array.from({length:frames},(_,i)=>.2*Math.sin(i*2*Math.PI*220/sampleRate))});
  const exported=await executeLocalStudioCommand('Paket: ["JSON: 1","Audio: normalisieren mono"]',{sources:[createTextSource('in.json','{"a":1}')],audio});
  const selection=exported.files.map(file=>new File([file.blob],file.fileName));
  const root=createRoot(document.getElementById('root'));
  try {
    await act(async()=>root.render(createElement(LocalStudioAssistant)));
    const result=()=>document.querySelector('[aria-label="Lokales Auftragsergebnis"]');
    assert.equal(result(),null);
    const input=document.querySelector('[aria-label="Gespeichertes lokales Paket"]');
    Object.defineProperty(input,'files',{configurable:true,value:selection});
    await act(async()=>input.dispatchEvent(new dom.window.Event('change',{bubbles:true})));
    for(let i=0;i<40&&!result();i++) await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10))});
    assert.ok(result(),document.body.textContent);
    assert.match(result().textContent,/Keine Neuproduktion/);
    assert.match(result().textContent,/zero-paketnachweis.json/);
    assert.equal(requests,0);
  } finally {
    await act(async()=>root.unmount()); dom.window.close();
    for(const [key,value] of Object.entries(previous)) { if(value===undefined) delete globalThis[key]; else globalThis[key]=value; }
  }
});
