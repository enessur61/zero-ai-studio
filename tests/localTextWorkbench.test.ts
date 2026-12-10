import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adaptLocalEditNewlines, createTextSource, readTextFiles, formatLocalJson, replaceExactText, searchLocalSources, researchLocalSources, createLocalTextBlob,
  TEXT_FILE_LIMIT, TEXT_SOURCE_LIMIT, TEXT_RESULT_LIMIT,
} from '../src/zero/studio/localTextWorkbench.ts';

const source = (text: string, name = 'code.ts') => createTextSource(name, text);
const file = (name: string, text: string) => new File([text], name);

test('local import preserves UTF-8 bytes, BOM, CRLF and duplicate filenames', async () => {
  const original = '\ufeffÄnderung\r\n日本語 🧪\r\n';
  const imported = await readTextFiles([file('notes.txt', original), file('notes.txt', 'zweite Datei')]);
  assert.equal(imported[0].text, original);
  assert.equal(imported[0].bytes, Buffer.byteLength(original));
  assert.equal(imported[1].name, imported[0].name);
  assert.ok(Object.isFrozen(imported[0]) && Object.isFrozen(imported));
  assert.throws(() => createTextSource('../secrets.txt', 'no'), /Dateiname/);
  assert.throws(() => createTextSource('bad\nname', 'no'), /Dateiname/);
  assert.throws(() => source('\ud800'), /UTF-8/);
});

test('local import rejects binary, malformed UTF-8 and unbounded batches before accepting anything', async () => {
  for (const data of [new Uint8Array([0x00, 0x41]), new Uint8Array([0xc3, 0x28]), new Uint8Array([0xff, 0xfe, 0x41, 0])]) {
    await assert.rejects(readTextFiles([file('good.txt', 'valid'), new File([data], 'bad.txt')]));
  }
  await assert.rejects(readTextFiles(Array.from({ length: TEXT_SOURCE_LIMIT + 1 }, () => file('f.txt', 'x'))), /acht/);
  let reads = 0;
  const large = { name: 'large.txt', size: TEXT_FILE_LIMIT + 1, arrayBuffer: async () => { reads++; return new ArrayBuffer(0); } };
  await assert.rejects(readTextFiles([large]), /gross/);
  const full = { ...large, size: TEXT_FILE_LIMIT };
  await assert.rejects(readTextFiles(Array.from({ length: 5 }, () => full)), /gross/);
  assert.equal(reads, 0);
  await assert.rejects(readTextFiles([{ ...full, size: 2 }]), /Dateigroesse/);
  assert.throws(() => source('ä'.repeat(TEXT_FILE_LIMIT / 2 + 1)), /Textlimit/);
  assert.throws(() => source('\n'.repeat(20_001)), /Textzeilen/);
});

test('aborted file reading never publishes partially imported sources', async () => {
  const controller = new AbortController();
  const data = new TextEncoder().encode('abc');
  let second = false;
  const first = { name: 'first.txt', size: 3, arrayBuffer: async () => { controller.abort(); return data.buffer; } };
  const other = { ...first, name: 'other.txt', arrayBuffer: async () => { second = true; return data.buffer; } };
  await assert.rejects(readTextFiles([first, other], controller.signal), { name: 'AbortError' });
  assert.equal(second, false);
});

test('JSON formatter changes only whitespace, preserves duplicate keys, numeric lexemes and string escapes', () => {
  const input = String.raw` { "big":900719925474099312345,"a":-0,"exp":1e+309,"a":1.00,"unicode":"\u0041","quote":"a\"b","x":[true,null,{"q":[]}],"obj":{},"__proto__":{"ok":true} } `;
  const original = source(input, 'data.json');
  const artifact = formatLocalJson(original);
  assert.equal(artifact.text, '{\n  "big": 900719925474099312345,\n  "a": -0,\n  "exp": 1e+309,\n  "a": 1.00,\n  "unicode": "\\u0041",\n  "quote": "a\\\"b",\n  "x": [\n    true,\n    null,\n    {\n      "q": []\n    }\n  ],\n  "obj": {},\n  "__proto__": {\n    "ok": true\n  }\n}\n');
  assert.equal(original.text, input);
  assert.deepEqual(JSON.parse(artifact.text), JSON.parse(input));
  for (const value of ['null', 'true', '[]', '{}', '"x y"', '1e-8']) assert.equal(formatLocalJson(source(value)).text, `${value}\n`);
  assert.equal(formatLocalJson(source(artifact.text)).text, artifact.text);
});

test('JSON formatter fails closed on syntax, depth and expansion limits', () => {
  for (const value of ['', '{"a":1,}', '[NaN]', '{"a":01}', 'true false', '{//comment\n"a":1}']) {
    assert.throws(() => formatLocalJson(source(value)), /JSON-Syntax/);
  }
  assert.throws(() => formatLocalJson(source('['.repeat(101) + '0' + ']'.repeat(101))), /Verschachtelung/);
  const nested = '['.repeat(80) + Array.from({ length: 9000 }, () => '0').join(',') + ']'.repeat(80);
  assert.throws(() => formatLocalJson(source(nested)), /zu gross/);
});

test('exact text edit retains original bytes and line endings, supports deletion and literal replacement characters', () => {
  const original = source('first\r\nconst old = "value";\r\nlast\r\n', 'script.html');
  const edited = replaceExactText(original, 'const old = "value";', 'const next = "$& $1";');
  assert.equal(edited.text, 'first\r\nconst next = "$& $1";\r\nlast\r\n');
  assert.match(edited.summary, /Originalzeile 2/);
  assert.equal(edited.fileName, 'zero-bearbeitet-script.html.txt');
  assert.equal(original.text, 'first\r\nconst old = "value";\r\nlast\r\n');
  assert.equal(replaceExactText(original, 'last\r\n', '').text, 'first\r\nconst old = "value";\r\n');
  for (const search of ['', 'missing', 'a']) assert.throws(() => replaceExactText(source('aaaa'), search, 'x'));
  assert.throws(() => replaceExactText(source('aaaa'), 'aaa', 'x'), /Mehrere Treffer/);
  assert.throws(() => replaceExactText(source('one'), 'one', 'one'), /veraenderte/);
});

test('multi-source research ranks exact normalized words, not substrings, and preserves original line and column references', () => {
  const files = [source('Start\r\nZERO Engine\r\nEnd\r\n', 'same.txt'), source('ZeroCost\nEnginE\nＺＥＲＯ engine\n', 'same.txt')];
  const found = searchLocalSources(files, 'zero engine ZERO');
  assert.deepEqual(found.terms, ['zero','engine']);
  assert.equal(found.totalMatchingLines, 3);
  assert.deepEqual(found.hits.map(hit => [hit.source,hit.line,hit.matched]), [[1,2,2],[2,3,2],[2,2,1]]);
  for (const hit of found.hits) {
    const line = files[hit.source - 1].text.split(/\r\n|\n|\r/)[hit.line - 1];
    assert.equal(hit.excerpt, line.slice(hit.startColumn - 1, hit.endColumn));
  }
  const report = researchLocalSources(files, 'zero engine');
  assert.match(report.text, /S1: same.txt/);
  assert.match(report.text, /S2: same.txt/);
  assert.match(report.text, /\[S1:L2:C1-11\] Zeile\nZERO Engine/);
  assert.doesNotMatch(report.text, /ZeroCost/);
  assert.match(researchLocalSources(files, 'notfound').text, /Keine Treffer/);
  assert.throws(() => searchLocalSources(files, '...'), /Suchbegriffe/);
});

test('research bounds result counts and long excerpts while retaining exact source coordinates', () => {
  const line = '🚀'.repeat(400) + ' query ' + 'x'.repeat(900);
  const files = [source(line + '\r\n' + Array.from({ length: 45 }, () => 'query').join('\r\n'))];
  const result = searchLocalSources(files, 'query');
  assert.equal(result.totalMatchingLines, 46);
  assert.equal(result.hits.length, 12);
  const first = result.hits[0];
  assert.equal(first.line, 1);
  assert.equal(first.completeLine, false);
  assert.ok(first.excerpt.length <= 512 && first.excerpt.includes('query'));
  assert.equal(first.excerpt, line.slice(first.startColumn - 1, first.endColumn));
  assert.ok(!first.excerpt.includes('\ufffd'));
  assert.throws(() => searchLocalSources(files, Array.from({ length: 13 }, (_, i) => `q${i}`).join(' ')), /zwoelf/);
  assert.throws(() => searchLocalSources([{...files[0],bytes:0}], 'query'), /Quellengroesse/);
});

test('generated artifacts are inert UTF-8 blobs with bounded bytes and safe names', async () => {
  const artifact = replaceExactText(source('old 🧪', 'test.js'), 'old', '<script>alert(1)</script>');
  const blob = createLocalTextBlob(artifact);
  assert.equal(blob.type, 'text/plain;charset=utf-8');
  assert.equal(await blob.text(), '<script>alert(1)</script> 🧪');
  assert.equal(blob.size, Buffer.byteLength(artifact.text));
  for (const fileName of ['../test.txt', 'script.html', 'foo.svg', 'file.exe', 'bad\n.txt']) assert.throws(() => createLocalTextBlob({ ...artifact, fileName }), /Text-/);
  assert.throws(() => createLocalTextBlob({ ...artifact, text: 'a'.repeat(TEXT_RESULT_LIMIT + 1) }));
});


test('multi-line textarea edits can explicitly use CRLF without touching other source lines', () => {
  const original = source('first\r\nold1\r\nold2\r\nlast\n');
  assert.throws(() => replaceExactText(original, 'old1\nold2', 'new1\nnew2'), /fehlt/);
  assert.equal(replaceExactText(original, adaptLocalEditNewlines('old1\nold2', true),
    adaptLocalEditNewlines('new1\nnew2', true)).text, 'first\r\nnew1\r\nnew2\r\nlast\n');
  assert.equal(adaptLocalEditNewlines('a\nb', false), 'a\nb');
});

test('research does not treat clipped word fragments as additional query matches', () => {
  const longWord = 'a'.repeat(470);
  const input = 'x'.repeat(90) + ' ' + longWord + ' prefix' + 'target' + 'suffix'.repeat(100);
  const result = searchLocalSources([source(input)], longWord + ' target');
  assert.equal(result.hits[0].matched, 1);
  assert.ok(result.hits[0].excerpt.includes(longWord));
});
