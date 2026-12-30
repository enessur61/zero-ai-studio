import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountDialogueFrames} from '../src/zero/workspace/dialogueFrameViewer.ts';

const later=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t){
  const dom=new JSDOM('<div id="mount"></div>',{url:'https://test.invalid/',pretendToBeVisual:true});
  const old={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch};
  const calls=[];
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,
    fetch:async()=>{calls.push('network');throw Error('offline');}});
  t.after(()=>{assert.deepEqual(calls,[]);dom.window.close();Object.assign(globalThis,old)});
  const root=document.getElementById('mount');
  const button=text=>[...root.querySelectorAll('button')].find(el=>el.textContent===text);
  const press=async text=>{const b=button(text);assert.ok(b&&!b.disabled,text);b.click();await later();};
  return {root,button,press};
}
const pictures=centre=>[-2,-1,0,1,2].map(n=>({frame:centre+n,picture:'data:image/png;base64,'+(centre+n)}));
test('one local read supports all steps, return to measurement, zoom and close without changing the film',async t=>{
  const {root,press,button}=setup(t);
  const calls=[];
  const dispose=mountDialogueFrames(root,146,async anchor=>{calls.push(anchor);return pictures(anchor)});
  assert.equal(calls.length,0);
  await press('Bild für Bild ansehen');
  const shown=()=>root.querySelector('img')?.alt;
  assert.equal(shown(),'Einzelbild 147');
  assert.ok(button('Messbild').disabled);
  await press('Zurück');await press('Zurück');
  assert.equal(shown(),'Einzelbild 145');
  assert.ok(button('Zurück').disabled);
  await press('Vergrößern');
  assert.equal(button('Verkleinern').getAttribute('aria-pressed'),'true');
  await press('Messbild');await press('Weiter');await press('Weiter');
  assert.ok(button('Weiter').disabled);
  assert.match(root.textContent,/2 Bilder danach/);
  assert.equal(shown(),'Einzelbild 149');
  await press('Verkleinern');
  await press('Messbild');
  assert.match(root.textContent,/Bild 147 · 6,083 s · Messbild/);
  await press('Schließen');
  assert.equal(root.querySelector('img'),null);
  assert.equal(document.activeElement,button('Bild für Bild ansehen'));
  assert.deepEqual(calls,[146]);
  dispose();
  assert.equal(root.childElementCount,0);
});

test('abort, pagehide and replacement ignore late reads even if a decoder never acknowledges cancellation',async t=>{
  const {root,press}=setup(t);
  const reads=[];
  const load=(anchor,signal)=>new Promise(resolve=>reads.push({anchor,signal,resolve}));
  const dispose=mountDialogueFrames(root,146,load);
  await press('Bild für Bild ansehen');
  await press('Laden abbrechen');
  assert.ok(reads[0].signal.aborted);
  await press('Bild für Bild ansehen');
  window.dispatchEvent(new window.Event('pagehide'));
  await later();
  assert.ok(reads[1].signal.aborted);
  await press('Bild für Bild ansehen');
  dispose();
  assert.ok(reads[2].signal.aborted);
  const close=mountDialogueFrames(root,190,load);
  await press('Bild für Bild ansehen');
  for(const item of reads.slice(0,3))item.resolve(pictures(item.anchor));
  await later();
  assert.equal(root.querySelector('img'),null);
  reads.at(-1).resolve(pictures(190));
  await later();
  assert.equal(root.querySelector('img').alt,'Einzelbild 191');
  close();
});

test('hidden, incomplete and unsupported reads leave the original measurement available for another attempt',async t=>{
  const {root,press}=setup(t);
  let n=0;
  let visible=false;
  Object.defineProperty(document,'visibilityState',{get:()=>visible?'visible':'hidden'});
  const dispose=mountDialogueFrames(root,146,async centre=>{
    n++;
    if(n===1)throw Error('decoder details');
    if(n===2)return pictures(190);
    return pictures(centre);
  });
  await press('Bild für Bild ansehen');
  assert.equal(n,0);visible=true;
  for(let i=0;i<2;i++){
    await press('Bild für Bild ansehen');
    assert.match(root.textContent,/Einzelbilder nicht verfügbar/);
    assert.doesNotMatch(root.textContent,/decoder details/);
    assert.equal(root.querySelector('img'),null);
  }
  await press('Bild für Bild ansehen');
  assert.equal(root.querySelector('img').alt,'Einzelbild 147');
  dispose();
});
