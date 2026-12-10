import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('local assistant only executes explicit commands and clears results before another run or unmount', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT, fetch: globalThis.fetch };
  let requests = 0;
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async () => { requests++; throw new Error('Unexpected request'); } });
  let root, act;
  try {
    const react = await import('react'); act = react.act;
    const { createRoot } = await import('react-dom/client');
    const { LocalStudioAssistant } = await import('../components/LocalStudioAssistant.tsx');
    root = createRoot(document.getElementById('root'));
    await act(async () => root.render(react.createElement(LocalStudioAssistant, { initialCommand: 'JSON: 1' })));
    const result = () => document.querySelector('[aria-label="Lokales Auftragsergebnis"]');
    const button = text => Array.from(document.querySelectorAll('button')).find(item => item.textContent === text);
    assert.equal(result(), null, 'handoff is an unexecuted draft');
    const input = document.querySelector('[aria-label="Lokale Textquellen"]');
    const file = new File(['{"value":900719925474099312345}'], 'original.json');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new dom.window.Event('change', { bubbles: true })));
    assert.equal(result(), null);
    await act(async () => button('Lokal ausführen').click());
    assert.match(result().querySelector('pre').textContent, /900719925474099312345/);
    assert.match(result().textContent, /zero-formatiert.json/);
    await act(async () => button('Suche: ZERO Engine').click());
    assert.equal(result(), null, 'editing the command invalidates output');
    await act(async () => button('Lokal ausführen').click());
    assert.match(result().querySelector('pre').textContent, /Keine Treffer/);
    await act(async () => button('Lokale Daten leeren').click());
    assert.equal(result(), null);
    assert.equal(document.querySelector('textarea').value, '');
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
