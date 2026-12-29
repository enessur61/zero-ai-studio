import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { changeDirectorDrafts, emptyDirectorDrafts } from '../src/zero/memory/directorDrafts.ts';

test('Director opens an explicit draft as a new local brief without sending, starting or consenting',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid/'});
  dom.window.HTMLCanvasElement.prototype.getContext=()=>null;
  const originals={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const {createElement,act}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {FilmDirectorView}=await import('../components/FilmDirectorView.tsx');
  const root=createRoot(document.getElementById('root'));
  t.after(async()=>{
    await act(async()=>root.unmount());
    dom.window.close();
    Object.assign(globalThis,originals);
  });
  const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===text);
  const control=(name,selector)=>[...document.querySelectorAll('label')].find(l=>l.textContent.includes(name))?.querySelector(selector);
  const clicks=async label=>{ const el=button(label);assert.ok(el,label);assert.ok(!el.disabled,label);await act(async()=>el.click()); };
  const select=async(label,value)=>act(async()=>{
    const el=control(label,'select');
    el.value=value;el.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  });
  const setText=async(el,value)=>act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
    el.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  });
  const requests=[];
  const outside=[];
  let database=emptyDirectorDrafts();
  let simulate='ok';
  let release;
  globalThis.fetch=async (input,init)=>{
    if (input==='/api/continuity/series')return Response.json({series:[]});
    if (input!=='/api/film/drafts') {outside.push(input);return Response.json({},{status:500});}
    requests.push(init.method);
    assert.equal(init.cache,'no-store');
    if(init.method==='PUT'){
      assert.equal(init.headers.get('x-zero-drafts'),'neon');
      const change=JSON.parse(init.body);
      if(simulate==='conflict')return Response.json({error:'Conflict'},{status:409});
      database=changeDirectorDrafts(database,change,new Date().toISOString()).book;
      if(simulate==='lost')throw new TypeError('network');
      if(simulate==='delayed')await new Promise(resolve=>{release=resolve});
    }
    return Response.json({book:database,location:'neon'});
  };
  await act(async()=>root.render(createElement(FilmDirectorView,{
    projects:[],characters:[],onProjectCreated:()=>outside.push('project'),onProjectUpdated:()=>outside.push('update'),
    onOpenVideoStudio(){},visible:true,
  })));
  const idea=document.querySelector('form textarea');
  assert.equal(requests.length,0);
  const text='Film über drei Schiffe und einen vergessenen Brief';
  await setText(idea,text);
  await select('Sprecherstimme','auto');
  const consent=control('Für eine neue Episode alle Sprechertexte','input');
  if(!consent.checked)await act(async()=>consent.click());
  assert.equal(consent.checked,true);
  await clicks('Meine Filmentwürfe');
  assert.ok(document.body.textContent.includes('Neon · Testbereich'));
  simulate='lost';
  await clicks('Entwurf speichern');
  assert.equal(idea.value,text);
  assert.match(document.body.textContent,/nicht bestätigt/);
  assert.equal(database.entries.length,1);
  assert.deepEqual(database.entries[0].draft,{idea:text,genre:'Neo-Noir Mystery Thriller',durationSec:80,
    characterId:'',seriesId:'',narration:'choose'});
  simulate='ok';
  await clicks('Aktualisieren');
  assert.equal(button('Aktueller Entwurf gesichert').disabled,true);
  await setText(idea,'Noch nicht gespeicherter Text');
  await clicks('Entwurf öffnen');
  await clicks('Abbrechen');
  assert.equal(idea.value,'Noch nicht gespeicherter Text');
  await clicks('Entwurf öffnen');
  await clicks('Eingabe ersetzen');
  assert.equal(idea.value,text);
  assert.equal(control('Sprecherstimme','select').value,'none');
  assert.ok(document.body.textContent.includes('Externe Freigaben sind zurückgesetzt'));
  await select('Sprecherstimme','auto');
  assert.equal(control('Für eine neue Episode alle Sprechertexte','input').checked,false);
  await clicks('Meine Filmentwürfe');
  await setText(idea,'Die zweite Fassung');
  simulate='conflict';
  await clicks('Entwurf speichern');
  assert.match(document.body.textContent,/anderen Tab/);
  assert.equal(idea.value,'Die zweite Fassung');
  await clicks('Aktualisieren');
  simulate='delayed';
  await clicks('Entwurf speichern');
  await setText(idea,'Noch neuere Eingabe');
  assert.equal(button('Speichert …').disabled,true);
  await act(async()=>release());
  assert.equal(idea.value,'Noch neuere Eingabe');
  assert.match(document.body.textContent,/seitdem geändert/);
  assert.equal(database.entries.length,2);
  simulate='ok';
  await act(async()=>document.querySelector('[aria-label^="Entwurf entfernen"]').click());
  await clicks('Abbrechen');
  assert.equal(database.entries.length,2);
  await act(async()=>document.querySelector('[aria-label^="Entwurf entfernen"]').click());
  await clicks('Entfernen bestätigen');
  assert.equal(database.entries.length,1);
  assert.equal(idea.value,'Noch neuere Eingabe');
  assert.deepEqual(outside,[]);
  assert.deepEqual(requests,['GET','PUT','GET','GET','PUT','GET','PUT','PUT']);
});
