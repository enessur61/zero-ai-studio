import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { VideoShareOperationGate,isVideoShareLeaseActive } from '../lib/videoShareLifecycle.ts';

test('local compact copies release the same share gate on background, rejection and unmount',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid/'});
  const originals={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
  const calls=[];
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true,
    fetch:async()=>{calls.push('network');throw Error('offline');}});
  const {act,createElement}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {CompactMp4Panel}=await import('../src/zero/workspace/CompactMp4Panel.tsx');
  const root=createRoot(document.querySelector('#root'));
  const gate=new VideoShareOperationGate();
  t.after(async()=>{await act(async()=>root.unmount());gate.setMounted(false);dom.window.close();Object.assign(globalThis,originals);});
  const blob=new Blob([new Uint8Array(20_000_000)],{type:'video/mp4'});
  const video=Object.freeze({blob,sizeBytes:blob.size,mimeType:blob.type,audioPlaybackVerified:false,
    hasAudioTrack:true,videoDecodeVerified:true,audioTrackMetadataVerified:true,durationSec:80});
  gate.setMounted(true);
  gate.updateCurrent(video,'p','p');
  let background=false;
  const render=async(v=video)=>act(async()=>root.render(createElement(CompactMp4Panel,{
    video:v,projectId:'p',title:'Hafen',gate,disabled:false,
    onBusy:value=>calls.push(value),onStart:()=>{
      calls.push('pause');
      if(background)window.dispatchEvent(new dom.window.Event('pagehide'));
    },
  })));
  const click=async()=>act(async()=>{document.querySelector('button').click();});
  await render({...video,videoDecodeVerified:false});
  assert.equal(document.querySelector('button'),null);
  await render();
  assert.match(document.body.textContent,/Kopie unter 20 MB für ChatGPT/);
  assert.deepEqual(calls,[]);
  gate.updateCurrent(video,'p','q');
  await click();
  assert.deepEqual(calls,[]);
  gate.updateCurrent(video,'p','p');
  background=true;
  await click();
  assert.match(document.body.textContent,/Erstellung abgebrochen/);
  assert.deepEqual(calls,[true,'pause',false]);
  assert.equal(isVideoShareLeaseActive(),false);
  background=false;
  await click();
  assert.match(document.body.textContent,/keine geprüfte Kopie/);
  assert.doesNotMatch(document.body.textContent,/Kopie speichern/);
  assert.deepEqual(calls,[true,'pause',false,true,'pause',false]);
  assert.equal(isVideoShareLeaseActive(),false);
  class Pending extends Blob {
    slice(){return {arrayBuffer:()=>new Promise(()=>{})};}
  }
  const pending={...video,blob:new Pending([blob],{type:blob.type})};
  gate.updateCurrent(pending,'p','p');
  await render(pending);
  assert.doesNotMatch(document.body.textContent,/keine geprüfte Kopie/);
  await click();
  assert.equal(isVideoShareLeaseActive(),true);
  gate.updateCurrent(video,'p','p');
  await render();
  assert.equal(isVideoShareLeaseActive(),false);
  assert.doesNotMatch(document.body.textContent,/Kopie abbrechen|abgebrochen|keine geprüfte Kopie/);
  gate.updateCurrent(pending,'p','p');
  await render(pending);
  await click();
  assert.equal(isVideoShareLeaseActive(),true);
  assert.equal(gate.begin(pending,'p','p'),null);
  await act(async()=>root.render(null));
  assert.equal(isVideoShareLeaseActive(),false);
  assert.deepEqual(calls.slice(-3),[true,'pause',false]);
  assert.equal(video.blob,blob);
});
