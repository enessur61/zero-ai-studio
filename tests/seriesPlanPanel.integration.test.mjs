import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { harborSeries } from '../src/zero/studio/harborSeries.ts';
import { resolveProductionSpecification } from '../lib/productionSpecification.ts';
import { resolveSceneSounds } from '../lib/sceneSound.ts';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { seriesPlanFile } from '../src/zero/memory/seriesPlan.ts';

test('private example takes only the two local, unlinked drafts and a new original third script',()=>{
  const entry={idea:'Erste Folge',genre:'Mystery',seriesId:'',durationSec:80,characterId:'',narration:'local-cast'};
  const reply={location:'test',neonExample:entry,continuation:{draft:{...entry,idea:'Zweite Folge'},videoBytes:100}};
  const arc=harborSeries(reply);
  assert.deepEqual(arc.beats.map(b=>[b.season,b.episode]),[[1,1],[1,2],[2,1]]);
  assert.match(arc.beats[2].text,/Hafenbuch/);
  const idea='Serie: Das Licht im Hafen\nStaffel 2, Folge 1\n'+arc.beats[2].text;
  assert.equal(resolveProductionSpecification(idea,80).durationSec,80);
  const film=buildOfflineFilmDraft({idea,genre:'Mystery',targetDurationSec:80,roleDialogue:true,localDialogueStage:true,
    roleCast:[{id:'mara',name:'Mara'},{id:'leif',name:'Leif'}]});
  assert.deepEqual(film.scenes.map(s=>s.durationSec),[20,20,20,20]);
  assert.deepEqual(resolveSceneSounds(film.scenes[0].soundCue),[{kind:'rain',untilSec:5}]);
  assert.equal(film.scenes.flatMap(s=>s.speechTurns).length,12);
  assert.doesNotMatch(arc.beats[0].text,/Hafenbuch/);
  for(const broken of [{location:'studio'},{neonExample:{...entry,seriesId:'x'}},{continuation:{draft:entry,videoBytes:1}},
    {neonExample:{...entry,generateImages:true}},{continuation:undefined}])assert.throws(()=>harborSeries({...reply,...broken}));
});

test('plan editor handles conflicts, preserves unsaved input and loads only the due episode as a local brief',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid/'});
  dom.window.HTMLCanvasElement.prototype.getContext=()=>null;
  const originals={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const {createElement,act}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {FilmDirectorView}=await import('../components/FilmDirectorView.tsx');
  let root=createRoot(document.getElementById('root'));
  t.after(async()=>{ await act(async()=>root.unmount());dom.window.close();Object.assign(globalThis,originals); });
  const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===text);
  const control=label=>document.querySelector('[aria-label="'+label+'"]');
  const click=async label=>{const el=button(label);assert.ok(el,label);assert.equal(el.disabled,false);await act(async()=>el.click());};
  const fill=async(el,text)=>act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,text);
    el.dispatchEvent(new dom.window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
  });
  const outside=[],writes=[];
  let mode='conflict';
  let series={id:'s',title:'Küste',genre:'Mystery',bible:'',logline:'',projectIds:[],createdAt:'',updatedAt:''};
  globalThis.fetch=async (path,options)=>{
    if(path==='/api/continuity/series')return Response.json({series:[series]});
    if(path==='/api/continuity/series/s/dramaturgy-analyses')return Response.json({analyses:[],decisions:[],applications:[]});
    if(path==='/api/continuity/series/s')return Response.json({series,episodes:[],events:[],relationships:[],locations:[],sceneVersions:[],
      knowledge:[],conflicts:[],semanticConflicts:[]});
    if(path!=='/api/continuity/series/s/plan'||options.method!=='PUT'){outside.push(path);return Response.json({},{status:500});}
    const request=JSON.parse(options.body);writes.push(request);
    if(mode==='conflict')return Response.json({error:'Bitte neu laden.'},{status:409});
    if(mode==='other')return Response.json({seriesId:'elsewhere',plan:{...request,revision:1}});
    // Simulate jsonb returning a different key order.
    series={...series,plan:{arcs:request.arcs.map(a=>({beats:a.beats.map(({text,episode,season})=>({text,episode,season})),title:a.title})),revision:1}};
    return Response.json({seriesId:'s',plan:series.plan});
  };
  await act(async()=>root.render(createElement(FilmDirectorView,{
    projects:[],characters:[],onProjectCreated:()=>outside.push('project'),onProjectUpdated:()=>outside.push('update'),
    onOpenVideoStudio(){},visible:true,
  })));
  const idea=document.querySelector('form textarea');
  await fill(idea,'Meinen Text behalten');
  await fill(control('Aktive Serie'),'s');
  await click('Handlungsbogen planen');
  await fill([...document.querySelectorAll('label')].find(l=>l.textContent.includes('Name des Handlungsbogens')).querySelector('input'),'Licht');
  for(const [phase,text] of [['Auslöser','Am Hafen\nBesetzung: [Ria, Pat]\nDialog [Ria]: Hallo.'],
    ['Wendepunkt','Am Leuchtturm'],['Auflösung','Eine geheime Kiste']])await fill(control(phase+' · Handlung'),text);
  await fill(control('Wendepunkt · Folge'),'1');
  await click('Folgenplan speichern');
  assert.equal(writes.length,0);
  await fill(control('Wendepunkt · Folge'),'2');
  await fill(control('Auflösung · Staffel'),'2');
  await fill(control('Auflösung · Folge'),'1');
  await click('Folgenplan speichern');
  assert.match(document.body.textContent,/neu laden/);
  mode='other';
  await click('Folgenplan speichern');
  assert.match(document.body.textContent,/Fassung nicht bestätigt/);
  assert.equal(control('Wendepunkt · Handlung').value,'Am Leuchtturm');
  mode='ok';
  await click('Folgenplan speichern');
  assert.equal(writes.length,3);
  assert.ok(writes.every(item=>item.revision===0&&item.arcs.length===1));
  assert.equal(idea.value,'Meinen Text behalten');
  assert.match(document.body.textContent,/S2 · F1/);
  await fill(control('Aktive Serie'),'');
  await fill(control('Aktive Serie'),'s');
  await click('Nächste Folge vorbereiten');
  await click('Zurück zum Plan');
  assert.equal(idea.value,'Meinen Text behalten');
  await click('Nächste Folge vorbereiten');
  await click('Als Filmidee übernehmen');
  assert.match(idea.value,/Serie: Küste\nStaffel 1, Folge 1\nAm Hafen/);
  assert.doesNotMatch(idea.value,/Kiste|Leuchtturm/);
  const voice=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Sprecherstimme'))?.querySelector('select');
  assert.equal(voice.value,'local-cast');
  assert.equal(control('Aktive Serie').value,'s');
  assert.match(document.body.textContent,/Folgenplan · Version 1/);
  const ownEdit=idea.value+'\nRegen setzt ein.';
  await fill(idea,ownEdit);
  await act(async()=>root.unmount());
  root=createRoot(document.getElementById('root'));
  await act(async()=>root.render(createElement(FilmDirectorView,{
    projects:[],characters:[],onProjectCreated:()=>outside.push('project'),onProjectUpdated:()=>outside.push('update'),
    onOpenVideoStudio(){},visible:true,
  })));
  assert.match(document.body.textContent,/Folgenplan · Version 1/);
  const restored=document.querySelector('form textarea');
  assert.equal(restored.value,ownEdit);
  await click('Aus Serie lösen');
  assert.equal(restored.value,ownEdit);
  assert.equal(control('Aktive Serie').value,'');
  await fill(control('Aktive Serie'),'s');
  assert.doesNotMatch(document.body.textContent,/Folgenplan · Version 1/);
  await click('Nächste Folge vorbereiten');
  await click('Als Filmidee übernehmen');
  assert.match(document.body.textContent,/Folgenplan · Version 1/);
  await fill(control('Aktive Serie'),'');
  await fill(control('Aktive Serie'),'s');
  assert.doesNotMatch(document.body.textContent,/Folgenplan · Version 1/);
  assert.equal(writes.length,3);
  assert.deepEqual(outside,[]);

  const {SeriesPlanPanel}=await import('../src/zero/workspace/SeriesPlanPanel.tsx');
  const stored={id:'project-a',status:'Schnittbereit',directorInput:{idea:'Serie: Küste\nS1E1'}};
  const opened=[];
  const show=projects=>act(async()=>root.render(createElement(SeriesPlanPanel,{
    series:{...series,projectIds:projects.map(p=>p.id)},projects,disabled:false,preview:false,
    onSave:()=>outside.push('write'),onOpen:()=>outside.push('new brief'),onProject:id=>opened.push(id),
  })));
  await show([stored]);
  assert.deepEqual(opened,[]);
  await act(async()=>control('Projekt S1 · F1').click());
  assert.deepEqual(opened,[]);
  await click('S1 · F1 öffnen');
  assert.deepEqual(opened,['project-a']);
  await show([stored,{...stored,id:'project-b'}]);
  assert.match(document.body.textContent,/mehrfach belegt/i);
  assert.equal(control('Projekt S1 · F1'),null);
  assert.equal(button('S1 · F1 öffnen'),undefined);
  assert.deepEqual(outside,[]);

  const file=seriesPlanFile(series);
  const original=series;
  const imported=[];
  series={...original,title:'Ziel',projectIds:[],plan:undefined};
  const empty=async()=>act(async()=>root.render(createElement(SeriesPlanPanel,{
    series,projects:[{...stored,id:'intervening'}],disabled:false,preview:false,onSave:plan=>imported.push(plan),
    onOpen:()=>outside.push('production'),onProject:()=>outside.push('open'),
  })));
  const pick=async blob=>act(async()=>{
    const input=control('ZERO-Folgenplandatei');
    Object.defineProperty(input,'files',{value:[blob],configurable:true});
    input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  });
  await empty();
  await pick(new Blob(['{}']));
  assert.match(document.body.textContent,/Keine gültige/);
  await pick(file);
  assert.match(document.body.textContent,/Vorlage „Küste“/);
  assert.match(document.body.textContent,/Eine geheime Kiste/);
  assert.equal(writes.length,3);
  await click('Vorlage schließen');
  assert.equal(writes.length,3);
  await pick(file);
  series={...series,projectIds:['intervening']};
  await empty();
  assert.equal(button('Als neuen Folgenplan speichern').disabled,true);
  await click('Vorlage schließen');
  assert.equal(control('ZERO-Folgenplandatei'),null);
  series={...series,projectIds:[]};
  await empty();
  await pick(file);
  await click('Als neuen Folgenplan speichern');
  assert.equal(writes.length,4);
  assert.deepEqual(writes.at(-1),{revision:0,arcs:original.plan.arcs});
  assert.deepEqual(imported,[original.plan]);
  assert.equal(series.title,'Ziel');
  assert.deepEqual(outside,[]);
});
