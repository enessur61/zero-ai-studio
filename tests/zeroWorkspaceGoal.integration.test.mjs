import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('workspace draft handoff consumes one live request, rejects busy and stale requests, and permits repeated text with a new id', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createElement, StrictMode, useState, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useGoalHandoff } = await import('../src/zero/workspace/useGoalHandoff.ts');
  const root = createRoot(document.getElementById('root'));
  let currentId = 1;
  const results = [];
  function request(id, text) {
    return { id, text, isCurrent: candidate => currentId === candidate, complete: (candidate, accepted) => results.push([candidate, accepted]) };
  }
  function Harness({ goal, available }) {
    const [draft, setDraft] = useState('original draft');
    useGoalHandoff(goal, setDraft, available);
    return createElement('output', null, draft);
  }
  async function render(goal, available = true) {
    await act(async () => root.render(createElement(StrictMode, null, createElement(Harness, { goal, available }))));
  }
  const read = () => document.querySelector('output').textContent;
  try {
    await render(request(1, 'film idea'));
    assert.equal(read(), 'film idea');
    assert.deepEqual(results, [[1, true]]);
    await render(request(1, 'duplicate'));
    assert.equal(read(), 'film idea');
    currentId = 2;
    await render(request(2, 'busy draft'), false);
    assert.deepEqual(results, [[1, true], [2, false]]);
    assert.equal(read(), 'film idea');
    await render(request(2, 'busy draft'), true);
    assert.equal(read(), 'film idea');
    currentId = 4;
    await render(request(3, 'stale draft'));
    assert.equal(read(), 'film idea');
    await render(request(4, 'film idea'));
    assert.deepEqual(results, [[1, true], [2, false], [4, true]]);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});


test('workspace starts an approved film or transfers a draft to the selected studio', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = {window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const {createElement,act}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {CreateView}=await import('../components/CreateView.tsx');
  const {TaskCenter}=await import('../src/zero/workspace/TaskCenter.tsx');
  const root=createRoot(document.getElementById('root'));
  const starts=[],opens=[],nav=[];
  const prompt='Erstelle eine 80 Sekunden lange Film-Episode';
  dom.window.sessionStorage.setItem('zero:studio-session:v1:workspace-goal',JSON.stringify(prompt));
  const render=async(ready,busy=false)=>act(async()=>root.render(createElement(CreateView,{onNavigate:v=>nav.push(v),onOpenGoal:v=>opens.push(v),onStartFilm:v=>starts.push(v),filmReady:ready,filmBusy:busy})));
  const submit=()=>document.querySelector('form button[type=submit]');
  try {
    await render(false);assert.equal(submit().disabled,true);
    await render(true,true);assert.equal(submit().disabled,true);
    await render(true,false);assert.equal(submit().disabled,false);
    assert.match(submit().textContent,/Film produzieren/);
    await act(async()=>{submit().click();assert.deepEqual(starts,[prompt]);});
    assert.deepEqual(opens,[]);assert.deepEqual(nav,[]);
    const edit = text => act(async () => {
      const textarea = document.querySelector('form textarea');
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, text);
      textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    const localPrompt = 'Lokales Storyboard: Reise nach Norden.';
    await edit(localPrompt);
    assert.match(submit().textContent, /Lokales Storyboard produzieren/);
    assert.match(document.querySelector('form').textContent, /Keine Übermittlung an externe KI-Dienste/);
    await act(async () => submit().click());
    assert.deepEqual(starts, [prompt, localPrompt]);
    assert.deepEqual(nav, []);
    await edit(prompt);
    const select=document.querySelector('form select');
    await act(async()=>{select.value='director';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
    await act(async()=>submit().click());assert.deepEqual(opens,[{text:prompt,destination:'director'}]);assert.equal(starts.length,2);
    const automationPrompt = 'Plane einen Workflow für Bild und Stimme';
    await act(async()=>{select.value='auto';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
    await edit(automationPrompt);
    assert.match(submit().textContent, /ZERO Agents öffnen/);
    await act(async()=>submit().click());
    assert.deepEqual(opens.at(-1), {text:automationPrompt,destination:'automation'});
    assert.equal(starts.length,2);

    const { BrainView } = await import('../components/BrainView.tsx');
    const resolved = [];
    const automationGoalHandoff = { id: 1, text: automationPrompt, isCurrent: () => true, complete: (...args) => resolved.push(args) };
    const project = {
      id: 'existing-project', title: 'Projekt Nord', version: 3, directorMode: 'ltx-full',
      scenes: [{ id: 'one', title: 'Szene 1', durationSec: 8 }], assets: [{ type: 'image' }],
    };
    const renderBrain = (handoff, projects = [project]) => act(async () => root.render(createElement(BrainView, {
      initialMessages: [], projects, initialRuns: [], initialMode: 'automation', automationGoalHandoff: handoff,
    })));
    await renderBrain(automationGoalHandoff);
    assert.equal(document.querySelector('[aria-label="Automatisierungsziel"]').value, automationPrompt);
    assert.deepEqual(resolved, [[1, true]]);
    assert.equal(dom.window.sessionStorage.getItem('zero:studio-session:v1:brain-automation-goal'), JSON.stringify(automationPrompt));
    assert.match(document.querySelector('form button[type=submit]').textContent, /Workflow planen/);
    const projectPicker = document.querySelector('#zero-agent-review-project');
    const reviewButton = () => projectPicker.form.querySelector('button[type=submit]');
    assert.equal(reviewButton().disabled, true);
    await act(async () => {
      projectPicker.value = project.id;
      projectPicker.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => reviewButton().click());
    assert.match(projectPicker.form.querySelector('[role=status]').textContent, /Version 3 gültig · 8 s.*Bilder 1/);
    const updatedProject = { ...project, version: 4, scenes: [{ ...project.scenes[0], durationSec: 11 }] };
    await renderBrain(undefined, [updatedProject]);
    assert.equal(projectPicker.form.querySelector('[role=status]'), null, 'a stale project review disappears');
    await act(async () => reviewButton().click());
    assert.match(projectPicker.form.querySelector('[role=status]').textContent, /höchstens 10 Sekunden pro Szene/);
    await act(async()=>root.render(createElement(TaskCenter,{tasks:{director:{state:'running',percent:25,label:'Szenen gespeichert',history:[{percent:2,label:'Modell geprüft'},{percent:25,label:'Szenen gespeichert'}]},models:null,brain:null,music:null},onOpen(){}})));
    assert.match(document.querySelector('[aria-label="Tatsächlich gemeldete Produktionsschritte"]').textContent,/Modell geprüft.*Szenen gespeichert/s);
  } finally {await act(async()=>root.unmount());dom.window.close();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}
});

test('project preflight submits a canonical research batch only after explicit valid input', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { ProjectPreflight } = await import('../src/zero/workspace/ProjectPreflight.tsx');
  const root = createRoot(document.getElementById('root'));
  const project = { id: 'one', title: 'Projekt Nord', version: 3, scenes: [], assets: [] };
  const other = { ...project, id: 'two' };
  const submissions = [];
  const render = (scheduling = false) => act(async () => root.render(createElement(ProjectPreflight, {
    projects: [project, other], scheduling, onSchedule: (...args) => submissions.push(args),
  })));
  const changeSelect = (select, value) => act(async () => {
    select.value = value;
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  const edit = text => act(async () => {
    const area = document.querySelector('textarea');
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(area, text);
    area.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  const submit = () => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Studioablauf starten'));
  try {
    await render();
    await changeSelect(document.querySelector('#zero-agent-review-project'), project.id);
    const workflow = [...document.querySelectorAll('select')].find(select => select.id !== 'zero-agent-review-project');
    await changeSelect(workflow, 'project-research-batch-v1');
    assert.equal(submit().disabled, true);
    await edit('Zug\nzug');
    assert.equal(submit().disabled, true);
    await edit('A\nB\nC\nD\nE');
    assert.equal(submit().disabled, true);
    await edit('  Zug  \nRegen   im Norden');
    assert.equal(submit().disabled, false);
    assert.equal(submissions.length, 0);
    await render(true);
    assert.equal(submit().disabled, true);
    await render();
    await act(async () => submit().click());
    assert.deepEqual(submissions, [[project, 'project-research-batch-v1', undefined, '["Zug","Regen im Norden"]', false]],
      'a local research batch never grants consent to an external model');
    await changeSelect(document.querySelector('#zero-agent-review-project'), other.id);
    assert.equal(document.querySelector('textarea').value, '');
    assert.equal(submit().disabled, true);
    assert.equal(submissions.length, 1);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  }
});
