import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('a failed studio leaves a mounted sibling and its state intact; retry is local', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createElement: h, useState, useEffect, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { StudioPane } = await import('../src/zero/workspace/StudioPane.tsx');
  const root = createRoot(document.getElementById('root'));
  let mounts = 0, unmounts = 0, failures = 0, broken = false;
  function Running() {
    const [count, setCount] = useState(0);
    useEffect(() => { mounts++; return () => { unmounts++; }; }, []);
    return h('button', { id: 'running', onClick: () => setCount(n => n + 1) }, String(count));
  }
  function Other() {
    if (broken) throw Error('fixture');
    return h('output', { id: 'other' }, 'ready');
  }
  const render = () => root.render(h('main', null,
    h(StudioPane, { label: 'Film' }, h(Running)),
    h(StudioPane, { label: 'Bild', onFailure: () => failures++ }, h(Other))));
  try {
    await act(async () => render());
    await act(async () => document.getElementById('running').click());
    broken = true;
    await act(async () => render());
    assert.equal(document.getElementById('running').textContent, '1');
    assert.equal(mounts, 1);
    assert.equal(unmounts, 0);
    assert.equal(failures, 1);
    assert.match(document.querySelector('[role=alert]').textContent, /Bild konnte nicht geladen/);
    broken = false;
    await act(async () => document.querySelector('[role=alert] button').click());
    assert.equal(document.getElementById('other').textContent, 'ready');
    assert.equal(document.getElementById('running').textContent, '1');
    assert.equal(mounts, 1);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});
