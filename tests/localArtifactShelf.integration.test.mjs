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

test('explicit batch share inserts two real WAVs at once and excludes text reports', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { StudioFusionProvider, ShareLocalArtifactBatch } = await import('../src/zero/workspace/StudioFusion.tsx');
  const sampleRate=16000, frames=8000;
  const tone=frequency=>audioBufferToWavBlob({length:frames,sampleRate,numberOfChannels:1,getChannelData:()=>Float32Array.from({length:frames},(_,i)=>.2*Math.sin(i*2*Math.PI*frequency/sampleRate))});
  const shelf=new LocalArtifactShelf(), root=createRoot(document.getElementById('root'));
  const files=[{fileName:'first.wav',blob:tone(220)},{fileName:'second.wav',blob:tone(440)},{fileName:'report.txt',blob:new Blob(['inert'],{type:'text/plain;charset=utf-8'})}];
  const changes=[]; const unsubscribe=shelf.subscribe(()=>changes.push(shelf.snapshot().length));
  try {
    await act(async()=>root.render(createElement(StudioFusionProvider,{shelf,reportTask:()=>{}},createElement(ShareLocalArtifactBatch,{files}))));
    assert.equal(shelf.snapshot().length,0);
    const button=[...document.querySelectorAll('button')].find(item=>item.textContent==='Alle 2 Medien gemeinsam freigeben');
    assert.ok(button);
    await act(async()=>button.click());
    for(let i=0;i<40&&shelf.snapshot().length!==2;i++) await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10))});
    assert.equal(shelf.snapshot().length,2);
    assert.deepEqual(changes,[2]);
    assert.ok(shelf.snapshot().every(item=>item.kind==='audio'));
    assert.match(document.body.textContent,/Alle Medien in lokaler Ablage/);
  } finally {
    unsubscribe(); await act(async()=>root.unmount()); shelf.close(); dom.window.close();
    for(const [key,value] of Object.entries(previous)) { if(value===undefined) delete globalThis[key]; else globalThis[key]=value; }
  }
});

test('audio quality copy uses full original, reports measured correction and shares only on click', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://zero.example/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT, fetch: globalThis.fetch };
  let requests=0;
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async()=>{requests++;throw new Error('unexpected network request');} });
  const {createElement,act}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {StudioFusionProvider}=await import('../src/zero/workspace/StudioFusion.tsx');
  const {LocalAudioEditor}=await import('../components/LocalAudioEditor.tsx');
  const {readStudioPcmWav,inspectStudioAudioQuality}=await import('../lib/localAudioEditor.ts');
  const frames=8000,sampleRate=16000;
  const source=audioBufferToWavBlob({length:frames,sampleRate,numberOfChannels:1,getChannelData:()=>Float32Array.from({length:frames},(_,i)=>.2+.3*Math.sin(i*2*Math.PI*220/sampleRate))});
  const bytes=Buffer.from(await source.arrayBuffer());
  const shelf=new LocalArtifactShelf(), root=createRoot(document.getElementById('root'));
  const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.includes(text));
  const settle=async predicate=>{for(let i=0;i<60&&!predicate();i++) await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10))});assert.ok(predicate(),document.body.textContent);};
  try {
    await act(async()=>root.render(createElement(StudioFusionProvider,{shelf,reportTask:()=>{}},createElement(LocalAudioEditor,{
      currentAudio:`data:audio/wav;base64,${bytes.toString('base64')}`,currentVoice:'Test',projects:[],onProjectUpdated:()=>{throw new Error('unexpected project write');}
    }))));
    await act(async()=>button('Aktuelles Voiceover übernehmen').click());
    await settle(()=>Boolean(button('Qualitätskopie des gesamten Originals')));
    await act(async()=>{
      button('WAV bearbeiten & prüfen').click();
      window.dispatchEvent(new dom.window.Event('pagehide'));
    });
    await settle(()=>document.body.textContent.includes('Audiobearbeitung unterbrochen'));
    assert.equal(button('WAV herunterladen'),undefined);
    assert.equal(shelf.snapshot().length,0);
    await act(async()=>button('Qualitätskopie des gesamten Originals').click());
    await settle(()=>document.body.textContent.includes('Max. absoluter DC-Mittelwert'));
    assert.match(document.body.textContent,/DC-Mittelwert/);assert.match(document.body.textContent,/0\.2000/);
    assert.equal(shelf.snapshot().length,0);
    await act(async()=>button('Für andere Studios lokal freigeben').click());
    await settle(()=>shelf.snapshot().length===1);
    const pcm=await readStudioPcmWav(shelf.snapshot()[0].blob);
    assert.equal(pcm.frames,frames);assert.ok(Math.abs(inspectStudioAudioQuality(pcm).dc[0])<.0001);
    assert.equal(requests,0);assert.deepEqual(Buffer.from(await source.arrayBuffer()),bytes);
  } finally {
    await act(async()=>root.unmount());shelf.close();dom.window.close();
    for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}
  }
});
