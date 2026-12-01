import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSubtitleFile } from '../lib/subtitleFile.ts';

const srt = '1\n00:00:00,000 --> 00:00:02,000\nGrüße aus İstanbul 🚀\n\n2\n00:19:58,000 --> 00:20:00,000\nEnde';
test('standalone SRT preserves every UTF-8 byte and timestamp', async () => {
  const result = createSubtitleFile(srt, 'München / Folge 1');
  assert.equal(result.fileName, 'Munchen-Folge-1-untertitel.srt');
  assert.equal(result.blob.type, 'application/x-subrip;charset=utf-8');
  assert.equal(await result.blob.text(), srt);
  assert.equal(result.blob.size, new TextEncoder().encode(srt).length);
});
test('file name is bounded and cannot introduce path separators', () => {
  const result = createSubtitleFile(srt, '../' + 'x'.repeat(200) + '\\video');
  assert.equal(result.fileName, 'x'.repeat(64) + '-untertitel.srt');
  assert.equal(createSubtitleFile(srt, '🚀').fileName, 'zero-film-untertitel.srt');
});
test('empty subtitles never create a download artifact', () => {
  for (const text of ['', ' \n ']) assert.throws(() => createSubtitleFile(text, 'test'), /Keine Untertitel/);
});
