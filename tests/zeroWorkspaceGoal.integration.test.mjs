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
