import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('Task Center opens the paused episode and preserves edits when it is already open', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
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
  function Harness() {
    const [request, setRequest] = useState({ projectId: 'a' });
    return createElement('main', null,
      createElement(TaskCenter, {
        tasks: {
          director: { label: 'Gespeicherte Episode kann fortgesetzt werden', state: 'interrupted', projectId: 'b', percent: 31 },
          models: { label: 'Modell wird geprüft', state: 'running', projectId: 'a', percent: 33.6, cancel: () => { cancelled++; } },
          brain: null,
          music: null,
        },
        directResumeReady: true, onResumeDirector: id => directResumes.push(id),
        onOpen: (source, id) => {
          taskOpens.push([source, id]);
          if (id) setRequest({ projectId: id, keepCurrentEpisode: true });
        },
      }),
      createElement(FilmDirectorView, {
        projects, characters: [], openProjectRequest: request, onProjectCreated() {}, onProjectUpdated() {}, onOpenVideoStudio() {},
      }),
    );
  }
  const root = createRoot(document.getElementById('root'));
  const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.includes(text));
  const idea = () => document.querySelector('form textarea');
  try {
    await act(async () => root.render(createElement(Harness)));
    assert.equal(idea().value, 'Aktuelle Episode');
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
