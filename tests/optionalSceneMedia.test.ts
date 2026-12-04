import assert from 'node:assert/strict';
import { loadOptionalSceneMedia } from '../lib/optionalSceneMedia.ts';

const controller = new AbortController();
const warnings: string[] = [];
const values = [];
for (const name of ['valid-first', 'broken-voice', 'valid-last', 'broken-image']) {
  values.push(await loadOptionalSceneMedia(async () => {
    if (name.startsWith('broken')) throw new Error('decode failure');
    return name;
  }, controller.signal, () => warnings.push(name)));
}
assert.deepEqual(values, ['valid-first', null, 'valid-last', null]);
assert.deepEqual(warnings, ['broken-voice', 'broken-image']);
assert.equal(await loadOptionalSceneMedia(async () => 'valid-image', controller.signal, () => assert.fail()), 'valid-image');
await assert.rejects(() => loadOptionalSceneMedia(async () => { throw new DOMException('aborted', 'AbortError'); }, controller.signal, () => assert.fail()), { name: 'AbortError' });
const pre = new AbortController(); pre.abort();
await assert.rejects(() => loadOptionalSceneMedia(async () => assert.fail('must not load'), pre.signal, () => assert.fail()), { name: 'AbortError' });
const background = new AbortController();
const reason = new Error('Safari backgrounded');
await assert.rejects(() => loadOptionalSceneMedia(async () => { background.abort(reason); throw new Error('decode failure'); }, background.signal, () => assert.fail()), error => error === reason);
const afterLoad = new AbortController();
await assert.rejects(() => loadOptionalSceneMedia(async () => { afterLoad.abort(); return 'late'; }, afterLoad.signal, () => assert.fail()), { name: 'AbortError' });
const afterWarning = new AbortController();
await assert.rejects(() => loadOptionalSceneMedia(async () => { throw new Error('broken'); }, afterWarning.signal, () => afterWarning.abort()), { name: 'AbortError' });
await assert.rejects(() => loadOptionalSceneMedia(async () => { throw new Error('broken'); }, controller.signal, () => { throw new Error('observer failure'); }), /observer failure/);
console.log('optionalSceneMedia: mixed valid/invalid sources, warning delivery and terminal cancellation passed');
