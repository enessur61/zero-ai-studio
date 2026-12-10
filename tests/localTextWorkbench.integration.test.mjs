import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('workspace local tools produce a preview only on explicit execution and discard stale results', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT, fetch: globalThis.fetch };
  let requests = 0;
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async () => { requests++; throw new Error('Unexpected request'); } });
  let root, act;
  try {
    const react = await import('react');
    act = react.act;
    const { createRoot } = await import('react-dom/client');
    const { CreateView } = await import('../components/CreateView.tsx');
    root = createRoot(document.getElementById('root'));
    await act(async () => root.render(react.createElement(CreateView, {
      onNavigate: () => assert.fail('Unexpected navigation'), onOpenGoal: () => assert.fail('Unexpected goal dispatch'),
    })));
    const panel = Array.from(document.querySelectorAll('details')).find(item => item.querySelector('summary')?.textContent.includes('ZERO CODING'));
    assert.ok(panel);
    panel.open = true;
    const button = text => Array.from(panel.querySelectorAll('button')).find(item => item.textContent.includes(text));
    const preview = () => panel.querySelector('[aria-label="Lokales Werkzeugergebnis"]');
    const type = (element, value) => act(async () => {
      const prototype = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
      element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    const selectMode = value => act(async () => {
      const select = panel.querySelector('select');
      select.value = value;
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await type(panel.querySelector('textarea'), '{"zero":900719925474099312345}');
    await act(async () => button('Text als Quelle').click());
    assert.equal(preview(), null);
    await selectMode('json');
    await act(async () => button('JSON prüfen').click());
    assert.equal(preview().textContent, '{\n  "zero": 900719925474099312345\n}\n');
    await selectMode('research');
    assert.equal(preview(), null);
    await type(panel.querySelector('input:not([type=file])'), 'zero');
    await act(async () => button('Quellen durchsuchen').click());
    assert.match(preview().textContent, /\[S1:L1:C1-/);
    await type(panel.querySelector('input:not([type=file])'), 'unmatched');
    assert.equal(preview(), null);
    await act(async () => button('Lokale Daten leeren').click());
    assert.equal(panel.querySelector('select'), null);
    assert.equal(preview(), null);
    assert.equal(requests, 0);
  } finally {
    if (root) await act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
