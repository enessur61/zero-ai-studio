import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('Task Center opens the paused episode and preserves edits when it is already open', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  // Model selection must stay isolated even when the browser cannot render.
  dom.window.HTMLCanvasElement.prototype.getContext = () => null;
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const initialGlobals = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const { createElement, useState, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { TaskCenter } = await import('../src/zero/workspace/TaskCenter.tsx');
  const { FilmDirectorView } = await import('../components/FilmDirectorView.tsx');
  const initialFetch = globalThis.fetch;
  const unexpectedRequests = [];
  globalThis.fetch = async (input, init) => {
    if ((!init?.method || init.method === 'GET') && String(input) === '/api/continuity/series') return Response.json({ series: [] });
    unexpectedRequests.push([String(input), init?.method]);
    return Response.json({}, { status: 501 });
  };
  const project = (id, title) => ({
    id, title, logline: title, directorMode: 'storyboard', status: 'In Produktion',
    genre: 'Mystery', targetDurationSec: 80, scenes: [], characterIds: [], assets: [], snapshots: [], version: 1,
  });
  const projects = [project('a', 'Aktuelle Episode'), project('b', 'Gespeicherte Episode')];
  let cancelled = 0;
  const directResumes = [];
  const taskOpens = [];
  const workspaceFilmStartRef = { current: null };
  function Harness() {
    const [request, setRequest] = useState({ projectId: 'a' });
    return createElement('main', null,
      createElement(TaskCenter, {
        tasks: {
          director: { label: 'Gespeicherte Episode kann fortgesetzt werden', state: 'interrupted', projectId: 'b', percent: 31 },
          models: { label: 'Modell wird geprüft', state: 'running', projectId: 'a', percent: 33.6, cancel: () => { cancelled++; } },
          brain: null,
          music: null,
          montage: { label: 'Gesicherter Schnitt verfügbar', state: 'interrupted', projectId: 'b', percent: 0 },
        },
        directResumeReady: true, onResumeDirector: id => directResumes.push(id),
        onOpen: (source, id) => {
          taskOpens.push([source, id]);
          if (source === 'director' && id) setRequest({ projectId: id, keepCurrentEpisode: true });
        },
      }),
      createElement(FilmDirectorView, {
        projects, characters: [], openProjectRequest: request, workspaceFilmStartRef,
        onProjectCreated() {}, onProjectUpdated() {}, onOpenVideoStudio() {},
      }),
    );
  }
  const root = createRoot(document.getElementById('root'));
  const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.includes(text));
  const control = (text, selector) => [...document.querySelectorAll('label')]
    .find(label => label.textContent.includes(text)).querySelector(selector);
  const checkbox = text => control(text, 'input[type=checkbox]');
  const idea = () => document.querySelector('form textarea');
  try {
    await act(async () => root.render(createElement(Harness)));
    assert.equal(idea().value, 'Aktuelle Episode');
    assert.equal([...document.querySelectorAll('button')].filter(item => item.textContent.includes('Episode direkt fortsetzen')).length, 1);
    assert.match(document.querySelector('section[aria-label="ZERO TASK CENTER"]').textContent, /34 %/);
    await act(async () => button('Auftrag anhalten').click());
    assert.equal(cancelled, 1);
    await act(async () => button('Episode direkt fortsetzen').click());
    assert.deepEqual(directResumes, ['b']);
    assert.deepEqual(taskOpens, []);
    await act(async () => button('Modelle · Läuft').click());
    assert.deepEqual(taskOpens, [['models', undefined]]);
    await act(async () => button('Episode öffnen').click());
    assert.equal(idea().value, 'Gespeicherte Episode');
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(idea(), 'Lokale Änderung');
      idea().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await act(async () => button('Episode öffnen').click());
    assert.equal(idea().value, 'Lokale Änderung');
    assert.deepEqual(taskOpens, [['models', undefined], ['director', 'b'], ['director', 'b']]);
    await act(async () => button('Schnitt öffnen').click());
    assert.deepEqual(taskOpens.at(-1), ['montage', 'b']);
    assert.deepEqual(directResumes, ['b']);
    const uploadPermissions = [
      'Schnittbilder und Figurenreferenzen',
      'Einzelne eindeutig sprechende Figuren',
      'Erzähler und Figuren getrennt besetzen',
      'Für eine neue Episode alle Sprechertexte',
    ];
    const localScript = 'Drehbuch lokal erstellen';
    const cpuExport = '720p-Ersatzexport';
    await act(async () => {
      for (const [label, value] of [['Produktionsmodus', 'full'], ['Sprecherstimme', 'auto']]) {
        const select = control(label, 'select');
        select.value = value;
        select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      }
    });
    await act(async () => checkbox(cpuExport).click());
    const filmIdea = 'Erstelle einen 80 Sekunden langen Film mit Erzähler und Dialog.';
    await act(async () => workspaceFilmStartRef.current({ kind: 'new', idea: filmIdea }));
    assert.match(document.body.textContent, /Lokaler Videoexport in diesem Browser nicht verfügbar/);
    assert.equal(idea().value, 'Lokale Änderung');
    for (const permission of uploadPermissions) assert.equal(checkbox(permission).checked, false, permission);
    assert.equal(checkbox(localScript).checked, true);
    assert.equal(checkbox(cpuExport).checked, true);
    assert.deepEqual(unexpectedRequests, []);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = initialFetch;
    dom.window.close();
    for (const [key, value] of Object.entries(initialGlobals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('Task Center explicitly retrieves current delivery, transfers a WAV to the existing shelf and blocks late or revoked responses', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const initialFetch = globalThis.fetch;
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { StudioFusionProvider, LocalArtifactPicker } = await import('../src/zero/workspace/StudioFusion.tsx');
  const { LocalArtifactShelf } = await import('../src/zero/studio/localArtifactShelf.ts');
  const { TaskCenter } = await import('../src/zero/workspace/TaskCenter.tsx');
  const { createKernelTasks } = await import('../src/zero/kernel/taskRegistry.ts');
  const { advanceProjectReview, prepareProjectReview, verifiedStudioDelivery, listVerifiedStudioDeliveries } = await import('../src/zero/kernel/projectReviewScheduler.ts');
  const time = '2026-12-10T12:00:00Z';
  const project = { id:'project', ownerId:'owner', title:'Belegte Episode', version:2, updatedAt:time,
    scenes:[{id:'scene',durationSec:8,soundCue:'Schritte.',speechTurns:[{speakerId:'mara',text:'Nicht in der Übersicht anzeigen.'}]}], assets:[] };
  let run = prepareProjectReview([],project,'owner','delivery-run',time,'studio-assets-v1');
  for(let i=0;i<6 && run.status!=='abgeschlossen';i++) run=await advanceProjectReview({automationRuns:[run],projects:[project],memories:[]},time);
  assert.equal(run.status,'abgeschlossen');
  const deliveries = listVerifiedStudioDeliveries({automationRuns:[run],projects:[project],memories:[]},'owner');
  const delivery = verifiedStudioDelivery(run,project,'owner');
  const requests=[]; let revoked=false, delay=false, release;
  globalThis.fetch = async (input,init) => {
    requests.push(String(input));
    assert.equal(init?.cache,'no-store'); assert.equal(init?.credentials,'same-origin'); assert.ok(!init?.method || init.method==='GET');
    if(String(input)==='/api/automation/deliveries') return Response.json({deliveries});
    if(String(input)==='/api/automation/delivery-run/delivery') {
      if(revoked) return Response.json({error:'Resultat ist nicht mehr vollständig bestätigt.'},{status:409});
      if(delay) await new Promise(resolve=>{release=resolve;});
      return Response.json({delivery});
    }
    throw new Error('Unexpected request');
  };
  const shelf = new LocalArtifactShelf();
  const root = createRoot(document.getElementById('root'));
  const selected=[];
  const button = text => [...document.querySelectorAll('button')].find(item=>item.textContent.includes(text));
  const settle = async predicate => {
    for(let i=0;i<60&&!predicate();i++) await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    assert.ok(predicate(),document.body.textContent);
  };
  try {
    await act(async()=>root.render(createElement(StudioFusionProvider,{shelf,reportTask:()=>{}},
      createElement(TaskCenter,{tasks:createKernelTasks(),onOpen:()=>{}}),
      createElement(LocalArtifactPicker,{kind:'audio',onSelect:entry=>selected.push(entry)}))));
    assert.deepEqual(requests,[]);
    await act(async()=>button('Resultate abrufen').click());
    await settle(()=>Boolean(button('WAV lokal für Studios freigeben')));
    assert.match(document.body.textContent,/Belegte Episode · Version 2/);
    assert.doesNotMatch(document.body.textContent,/Nicht in der Übersicht anzeigen/);
    assert.equal(shelf.snapshot().length,0);
    await act(async()=>button('WAV lokal für Studios freigeben').click());
    await settle(()=>shelf.snapshot().length===1 && !button('WAV lokal für Studios freigeben').disabled);
    const stored=shelf.snapshot()[0];
    assert.equal(stored.deliveryOrigin.projectId,'project');
    const picker=document.querySelector('[aria-label="Freigegebene WAV"]');
    assert.match(picker.textContent,/Kopie aus Belegte Episode \(v2\)/);
    await act(async()=>{picker.value=stored.id;picker.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
    await act(async()=>button('Lokal übernehmen').click());
    assert.deepEqual(selected,[stored]);
    await act(async()=>button('WAV lokal für Studios freigeben').click());
    await settle(()=>document.body.textContent.includes('Bestätigte Medienkopie wiederverwendet'));
    assert.equal(shelf.snapshot()[0],stored); assert.equal(shelf.snapshot().length,1);
    revoked=true;
    await act(async()=>button('WAV lokal für Studios freigeben').click());
    await settle(()=>document.body.textContent.includes('Resultat ist nicht mehr vollständig bestätigt'));
    assert.equal(button('WAV lokal für Studios freigeben'),undefined);
    assert.equal(shelf.snapshot().length,1,'already handed-off local copy remains a copy');
    revoked=false;
    await act(async()=>button('Resultate abrufen').click());
    await settle(()=>Boolean(button('WAV lokal für Studios freigeben')));
    delay=true;
    await act(async()=>button('WAV lokal für Studios freigeben').click());
    await settle(()=>typeof release==='function');
    await act(async()=>shelf.close());
    await act(async()=>{release();await new Promise(resolve=>setTimeout(resolve,20));});
    assert.equal(shelf.snapshot().length,0);
    assert.equal(document.querySelector('[aria-label="ZERO TASK CENTER"]'),null);
    assert.deepEqual(requests,['/api/automation/deliveries','/api/automation/delivery-run/delivery','/api/automation/delivery-run/delivery','/api/automation/delivery-run/delivery','/api/automation/deliveries','/api/automation/delivery-run/delivery']);
  } finally {
    await act(async()=>root.unmount());globalThis.fetch=initialFetch;shelf.close();dom.window.close();
    for(const [key,value] of Object.entries(previous)) {if(value===undefined)delete globalThis[key];else globalThis[key]=value;}
  }
});

test('Task Center controls a persisted recovery successor and prepares its verified audio without starting duplicate work', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const initialFetch = globalThis.fetch;
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { StudioFusionProvider, LocalArtifactPicker } = await import('../src/zero/workspace/StudioFusion.tsx');
  const { LocalArtifactShelf } = await import('../src/zero/studio/localArtifactShelf.ts');
  const { readStudioPcmWav } = await import('../lib/localAudioEditor.ts');
  const { TaskCenter } = await import('../src/zero/workspace/TaskCenter.tsx');
  const { createKernelTasks } = await import('../src/zero/kernel/taskRegistry.ts');
  const { advanceProjectReview, prepareProjectReview, listStudioWorkspaceTasks, controlStudioWorkspaceTask, verifiedStudioDelivery, listVerifiedStudioDeliveries } = await import('../src/zero/kernel/projectReviewScheduler.ts');
  const time = '2026-12-10T12:00:00Z';
  const project = { id:'recovery-project', ownerId:'owner', title:'Wiederaufnahme', version:1, updatedAt:time,
    scenes:[{id:'scene',durationSec:8,soundCue:'Schritte.',speechTurns:[{speakerId:'mara',text:'Lokaler Dialog.'}]}], assets:[] };
  let state = { automationRuns: [prepareProjectReview([],project,'owner','original',time,'studio-assets-v1')], projects:[project],memories:[] };
  async function advance() {
    const next = await advanceProjectReview(state,time);
    if(next) state = {...state,automationRuns:state.automationRuns.map(run=>run.id===next.id?next:run)};
  }
  for(let i=0;i<3;i++)await advance();
  state.automationRuns[0].steps.find(step=>step.id==='sfx').artifact.text += 'AAAA';
  await advance(); assert.equal(state.automationRuns[0].status,'fehler');
  const requests=[]; let mutations=0;
  globalThis.fetch = async (input,init) => {
    const url=String(input); requests.push([url,init?.method??'GET']);
    assert.equal(init?.cache,'no-store'); assert.equal(init?.credentials,'same-origin');
    if(url==='/api/automation/workspace')return Response.json({tasks:listStudioWorkspaceTasks(state,'owner')});
    if(url.endsWith('/control')) {
      assert.equal(init.method,'POST'); const body=JSON.parse(init.body); assert.equal(body.confirmed,true);
      const id=url.split('/')[3];
      const result=controlStudioWorkspaceTask(state,'owner',id,body.revision,body.action,'successor',time);
      if(!result)return Response.json({error:'Auftragsstand geändert.'},{status:409});
      if(result.automationRuns!==state.automationRuns)mutations++;
      state={...state,automationRuns:result.automationRuns};
      return Response.json({runId:result.runId,tasks:listStudioWorkspaceTasks(state,'owner')},{status:body.action==='cancel'?200:202});
    }
    if(url==='/api/automation/deliveries')return Response.json({deliveries:listVerifiedStudioDeliveries(state,'owner')});
    if(url==='/api/automation/successor/delivery')return Response.json({delivery:verifiedStudioDelivery(state.automationRuns[0],project,'owner')});
    throw new Error('Unexpected request '+url);
  };
  const shelf=new LocalArtifactShelf(); const root=createRoot(document.getElementById('root'));
  const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.includes(text));
  const settle=async predicate=>{for(let i=0;i<80&&!predicate();i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});assert.ok(predicate(),document.body.textContent);};
  try {
    await act(async()=>root.render(createElement(StudioFusionProvider,{shelf,reportTask:()=>{}},
      createElement(TaskCenter,{tasks:createKernelTasks(),onOpen:()=>{}}),createElement(LocalArtifactPicker,{kind:'audio',onSelect:()=>{}}))));
    assert.deepEqual(requests,[]);
    await act(async()=>button('Aufträge abrufen').click());
    await settle(()=>Boolean(button('Fehlende Schritte erneut starten'))&&!button('Fehlende Schritte erneut starten').disabled);
    assert.match(document.body.textContent,/4 Prüfpunkte übernehmen · 2 Schritte ausführen/);
    assert.doesNotMatch(document.body.textContent,/Lokaler Dialog/);
    await act(async()=>button('Fehlende Schritte erneut starten').click());
    await settle(()=>Boolean(button('Gespeicherten Ablauf fortsetzen'))&&!button('Gespeicherten Ablauf fortsetzen').disabled);
    assert.equal(mutations,1); assert.equal(state.automationRuns[1].status,'fehler');
    assert.equal(state.automationRuns[0].recoverySourceId,'original');
    assert.equal(button('Fehlende Schritte erneut starten'),undefined);
    await act(async()=>button('Gespeicherten Ablauf fortsetzen').click());
    await settle(()=>document.body.textContent.includes('Gespeicherte Ausführung angefordert'));
    assert.equal(mutations,1,'resume wakes the same stored run without a new write');
    await advance(); await advance(); assert.equal(state.automationRuns[0].status,'abgeschlossen');
    await act(async()=>button('Aufträge aktualisieren').click());
    await settle(()=>button('Gespeicherten Ablauf fortsetzen')===undefined&&document.body.textContent.includes('abgeschlossen'));
    await act(async()=>button('Resultate abrufen').click());
    await settle(()=>Boolean(button('48-kHz-Mono-Kopie vorbereiten'))&&!button('48-kHz-Mono-Kopie vorbereiten').disabled);
    await act(async()=>button('48-kHz-Mono-Kopie vorbereiten').click());
    await settle(()=>shelf.snapshot().length===1&&!button('48-kHz-Mono-Kopie vorbereiten').disabled);
    const copy=shelf.snapshot()[0]; assert.equal(copy.deliveryOrigin.derivation.preset,'quality-mono-48khz-v2');
    assert.equal((await readStudioPcmWav(copy.blob)).sampleRate,48000);
    assert.match(document.querySelector('[aria-label="Freigegebene WAV"]').textContent,/Lokal bearbeitete Kopie aus Wiederaufnahme/);
    await act(async()=>button('48-kHz-Mono-Kopie vorbereiten').click());
    await settle(()=>document.body.textContent.includes('Vorhandene 48-kHz-Mono-Kopie wiederverwendet'));
    assert.equal(shelf.snapshot()[0],copy); assert.equal(mutations,1);
    assert.equal(requests.filter(([url])=>url.endsWith('/control')).length,2);
  } finally {
    await act(async()=>root.unmount());globalThis.fetch=initialFetch;shelf.close();dom.window.close();
    for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}
  }
});
