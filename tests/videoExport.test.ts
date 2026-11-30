import assert from 'node:assert/strict';
import { shareOrDownloadVideo } from '../lib/videoExport.ts';
const originalNavigator = globalThis.navigator, originalDocument = globalThis.document, originalWindow = globalThis.window;
const originalCreateObjectURL = URL.createObjectURL, originalRevokeObjectURL = URL.revokeObjectURL;
let clickedDownload = '', sharedFile: File | undefined, shareAllowed = true, canShareThrows = false;
const fakeAnchor = { href: '', download: '', rel: '', style: { display: '' }, click() { clickedDownload = this.download; }, remove() {} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
  share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; },
} });
Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => fakeAnchor, body: { appendChild() {} } } });
Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout() { return 1; } } });
URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => {};
try {
  const mp4 = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'video/mp4' });
  assert.equal(await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Film' }), 'shared');
  assert.equal(sharedFile?.name, 'Film.mp4'); assert.equal(sharedFile?.type, 'video/mp4');
  await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Film.mp4' });
  assert.equal(sharedFile?.name, 'Film.mp4');
  shareAllowed = false;
  const webm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x93])], { type: 'video/webm' });
  assert.equal(await shareOrDownloadVideo({ blob: webm, mimeType: 'video/webm', fileName: 'Film' }), 'downloaded');
  assert.equal(clickedDownload, 'Film.webm');
  assert.equal(await shareOrDownloadVideo({ blob: webm, mimeType: 'video/mp4', fileName: 'Wrong' }), 'downloaded');
  assert.equal(clickedDownload, 'Wrong.webm');
  shareAllowed = true; canShareThrows = true;
  assert.equal(await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Fallback' }), 'downloaded');
  assert.equal(clickedDownload, 'Fallback.mp4');
  const mislabeledWebm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'video/mp4' });
  await assert.rejects(shareOrDownloadVideo({ blob: mislabeledWebm, mimeType: 'video/mp4', fileName: 'Bad' }), /Container/);
  console.log('videoExport: MP4/WebM container signature, native File share, download fallback, and MIME mismatch guards passed');
} finally {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  URL.createObjectURL = originalCreateObjectURL; URL.revokeObjectURL = originalRevokeObjectURL;
}
