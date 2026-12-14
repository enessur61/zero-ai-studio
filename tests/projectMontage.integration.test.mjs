import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
test('montage view gates export on explicit source proof, invalidates edits and resets on project revision',async()=>{
  const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost/'});
  const previous={window:globalThis.window,document:globalThis.document,Image:globalThis.Image,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT,fetch:globalThis.fetch};
  let requests=0, reservations=0, delayedImage;
  let holdDecode=false;
  class ImageFixture {
    naturalWidth=640; naturalHeight=480;
    set src(value){this.value=value;if(holdDecode) delayedImage=this;else queueMicrotask(()=>this.onload?.());}
    removeAttribute(){this.value='';}
  }
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,Image:ImageFixture,IS_REACT_ACT_ENVIRONMENT:true,fetch:async()=>{requests++;throw Error('Unexpected request');}});
  let root,act;
  try {
    const react=await import('react');act=react.act;
    const {createRoot}=await import('react-dom/client');
    const {ProjectMontageEditor}=await import('../components/ProjectMontageEditor.tsx');
    const project={id:'p',ownerId:'owner',version:2,updatedAt:'now',assets:[{id:'one',type:'image',title:'Bild 1',url:png},{id:'two',type:'image',title:'Bild 2',url:png}]};
    const render=async p=>act(async()=>root.render(react.createElement(ProjectMontageEditor,{key:JSON.stringify([p.id,p.ownerId??null,p.version,p.updatedAt]),project:p,disabled:false,reserveRenderer:()=>{reservations++;return undefined;}})));
    root=createRoot(document.getElementById('root'));
    await render(project);
    const panel=()=>document.querySelector('details');
    const button=text=>Array.from(panel().querySelectorAll('button')).find(b=>b.textContent.includes(text));
    const waitFor=async predicate=>{for(let i=0;i<100&&!predicate();i++) await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});assert.ok(predicate(),'async montage checkpoint operation did not settle');};
    const select=async value=>act(async()=>{const el=panel().querySelector('select');el.value=value;el.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
    assert.equal(button('Montage lokal exportieren').disabled,true);
    await select('one');await act(async()=>button('Bild zum Schnitt hinzufügen').click());
    await select('two');await act(async()=>button('Bild zum Schnitt hinzufügen').click());
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    assert.equal(button('Montage lokal exportieren').disabled,false);
    assert.match(panel().textContent,/2 Bilder dekodiert/);
    await act(async()=>button('Regievarianten berechnen').click());
    assert.ok(button('Dynamische Regie übernehmen'));
    assert.match(panel().textContent,/nach Regeln empfohlen/);
    await act(async()=>button('Dynamische Regie übernehmen').click());
    assert.equal(button('Montage lokal exportieren').disabled,true,'applied direction invalidates source proof');
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    assert.equal(button('Montage lokal exportieren').disabled,false);
    await act(async()=>button('Regievarianten berechnen').click());
    assert.match(panel().textContent,/nach Regeln empfohlen/);
    // Reordering a shot invalidates the previously computed comparison.
    await act(async()=>panel().querySelector('[aria-label="Bild 2 nach vorne"]').click());
    assert.match(panel().textContent,/Varianten neu berechnen/);
    assert.equal(button('Dynamische Regie übernehmen'),undefined);
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    assert.equal(button('Montage lokal exportieren').disabled,false);

    const focusToggle=Array.from(panel().querySelectorAll('input[type=checkbox]')).find(el=>el.parentElement.textContent.includes('Zeitgenaue Fokusspur'));
    assert.ok(focusToggle);
    await act(async()=>focusToggle.click());
    assert.equal(button('Montage lokal exportieren').disabled,true,'new keyframes invalidate previous source proof');
    assert.ok(button('+ Keyframe'));
    await act(async()=>button('+ Keyframe').click());
    assert.ok(Array.from(panel().querySelectorAll('button')).some(el=>el.textContent.includes('50 %')));
    const curve=Array.from(panel().querySelectorAll('select')).find(el=>el.parentElement.textContent.startsWith('Interpolation'));
    await act(async()=>{curve.value='abprall';curve.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    assert.equal(button('Montage lokal exportieren').disabled,false);
    await act(async()=>panel().querySelector('[aria-label="Bild 2 nach vorne"]').click());
    assert.equal(button('Montage lokal exportieren').disabled,true);
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    await act(async()=>button('Montage lokal exportieren').click());
    assert.equal(reservations,1); assert.match(panel().textContent,/Ein anderer Videoauftrag läuft bereits/);
    await act(async()=>button('Schnitt für diese Sitzung sichern').click());
    await waitFor(()=>Boolean(dom.window.sessionStorage.getItem('zero:studio-session:v1:montage-checkpoint'))&&!panel().querySelector('fieldset').disabled);
    const checkpoint=dom.window.sessionStorage.getItem('zero:studio-session:v1:montage-checkpoint');
    assert.ok(checkpoint);
    assert.doesNotMatch(checkpoint,/data:image|blob:|videoDecodeVerified/);
    const pinned=JSON.parse(JSON.parse(checkpoint));assert.equal(pinned.version,2);assert.equal(pinned.sources.length,2);
    await render({...project,version:3,updatedAt:'later'});
    await waitFor(()=>!panel().querySelector('fieldset').disabled);
    assert.equal(button('Montage lokal exportieren').disabled,true);
    assert.equal(panel().querySelectorAll('textarea').length,0);
    await render({...project,ownerId:'other'});
    assert.equal(panel().querySelectorAll('textarea').length,0,'drafts must not cross owners');
    await render({...project,version:3,updatedAt:'later'});
    await render(project);
    await waitFor(()=>panel().querySelectorAll('textarea').length===2&&!panel().querySelector('fieldset').disabled);
    assert.equal(panel().querySelectorAll('textarea').length,2);
    assert.equal(button('Montage lokal exportieren').disabled,true,'reload must not restore decoder approval');
    // Same revision, different embedded bytes: do not restore the old edit.
    await render({...project,version:3,updatedAt:'later'});
    const changed={...project,assets:[{...project.assets[0],url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII='},project.assets[1]]};
    await render(changed);
    await waitFor(()=>!panel().querySelector('fieldset').disabled);
    assert.equal(panel().querySelectorAll('textarea').length,0);
    assert.match(panel().textContent,/alte Sicherung bleibt erhalten/);
    assert.equal(dom.window.sessionStorage.getItem('zero:studio-session:v1:montage-checkpoint'),checkpoint);
    await render({...project,ownerId:'other'});
    await render(project);
    await waitFor(()=>panel().querySelectorAll('textarea').length===2&&!panel().querySelector('fieldset').disabled);
    // A same-revision live refresh must not silently rebind an already loaded edit.
    await render(changed);
    assert.equal(panel().querySelectorAll('textarea').length,2);
    assert.equal(button('Schnitt und Quellen prüfen').disabled,true);
    assert.equal(button('Schnitt für diese Sitzung sichern').disabled,true);
    assert.ok(button('Aktuelle Quellen bewusst neu auswählen'));
    await act(async()=>button('Aktuelle Quellen bewusst neu auswählen').click());
    assert.equal(button('Schnitt und Quellen prüfen').disabled,false);
    assert.equal(button('Montage lokal exportieren').disabled,true);
    await render(project);
    holdDecode=true;
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    assert.ok(delayedImage);
    await act(async()=>{
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      delayedImage.onload?.();
    });
    assert.equal(button('Montage lokal exportieren').disabled,true,'late decode after pagehide must not authorize export');
    holdDecode=false;
    await act(async()=>button('Schnitt und Quellen prüfen').click());
    assert.equal(button('Montage lokal exportieren').disabled,false);
    await act(async()=>button('Gesicherten Schnitt entfernen').click());
    assert.equal(panel().querySelectorAll('textarea').length,2,'remove checkpoint without deleting edit');
    assert.equal(dom.window.sessionStorage.getItem('zero:studio-session:v1:montage-checkpoint'),'""');
    assert.equal(requests,0);
  }finally{
    if(root) await act(async()=>root.unmount());
    dom.window.close();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}
  }
});
