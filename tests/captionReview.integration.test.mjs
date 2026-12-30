import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { VideoShareOperationGate,isVideoShareLeaseActive } from '../lib/videoShareLifecycle.ts';
import { stripWidth,stripHeight } from '../src/zero/studio/compareCaptions.ts';

test('subtitle review prioritises a visible carry, pages through both originals and releases the active share operation',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid/'});
  const originals={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
  const calls=[],images=[];
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true,
    fetch:async()=>{calls.push('network');throw Error('offline');}});
  dom.window.HTMLCanvasElement.prototype.getContext=()=>({
    createImageData:(w,h)=>({data:new Uint8ClampedArray(4*w*h)}),
    putImageData:({data})=>images.push([...data.slice(0,4)]),
  });
  const {act,createElement:h}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {CaptionResults,CaptionReviewPanel}=await import('../src/zero/workspace/CaptionReview.tsx');
  const root=createRoot(document.querySelector('#root'));
  const gate=new VideoShareOperationGate();
  t.after(async()=>{await act(async()=>root.unmount());gate.setMounted(false);dom.window.close();Object.assign(globalThis,originals);});
  const click=label=>act(async()=>{
    const button=[...document.querySelectorAll('button')].find(b=>b.textContent===label);
    assert.ok(button && !button.disabled,label);button.click();
  });
  const strip=level=>new Uint8Array(stripWidth*stripHeight).fill(level);
  const data={count:2,images:['unclear','match','retained'].map((decision,i)=>({
    decision,active:i!==2,cue:1,frame:22+i,original:strip(40+i),copy:strip(90+i),
  }))};
  let closed=false;
  await act(async()=>root.render(h(CaptionResults,{data,close:()=>{closed=true;}})));
  assert.match(document.body.textContent,/1 von 3 Bildern/);
  assert.equal(document.querySelector('select').value,'2');
  assert.deepEqual(images.slice(-2),[[42,42,42,255],[92,92,92,255]]);
  await click('Zurück');
  assert.deepEqual(images.slice(-2),[[41,41,41,255],[91,91,91,255]]);
  await click('Weiter');
  await click('Bildprobe schließen');
  assert.equal(closed,true);
  const blob=new Blob(['m'],{type:'video/mp4'});
  const video={blob,subtitleSrt:'1\n00:00:00,000 --> 00:00:02,000\nGuten Morgen.',durationSec:20};
  const copy=new Blob(['v'],{type:blob.type});
  const props={gate,video,copy,projectId:'p',keys:{cues:1,expected:2,verified:1,portrait:true},disabled:false,
    onBusy:v=>calls.push(v),onStart:()=>window.dispatchEvent(new window.Event('pagehide'))};
  gate.setMounted(true);
  gate.updateCurrent(video,'p','other');
  await act(async()=>root.render(h(CaptionReviewPanel,props)));
  assert.match(document.body.textContent,/1 von 2 Untertitelwechseln/);
  await click('Schriftbild vergleichen');
  assert.deepEqual(calls,[]);
  gate.updateCurrent(video,'p','p');
  await click('Schriftbild vergleichen');
  assert.deepEqual(calls,[true,false]);
  assert.match(document.body.textContent,/Bildprobe abgebrochen/);
  assert.equal(isVideoShareLeaseActive(),false);
  await act(async()=>root.render(h(CaptionReviewPanel,{...props,keys:{...props.keys,portrait:false}})));
  assert.doesNotMatch(document.body.textContent,/Schriftbild vergleichen/);
});
