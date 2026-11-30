import assert from 'node:assert/strict';
import { shareOrDownloadVideo } from '../lib/videoExport.ts';
const originalNavigator = globalThis.navigator, originalDocument = globalThis.document, originalWindow = globalThis.window;
const originalCreateObjectURL = URL.createObjectURL, originalRevokeObjectURL = URL.revokeObjectURL;
const originalFile = globalThis.File, originalDateNow = Date.now;
let fakeNow = 0;
Date.now = () => fakeNow;
let clickedDownload = '', sharedFile: File | undefined, shareAllowed = true, canShareThrows = false, createElementThrows = false;
let shareError: Error | undefined;
const revokedUrls: string[] = [];
const scheduledTimers: Array<() => void> = [];
let clickThrows = false;
const fakeAnchor = { href: '', download: '', rel: '', style: { display: '' }, click() { if (clickThrows) throw new Error('synthetic download activation failure'); clickedDownload = this.download; }, remove() {} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
  share: async (data: ShareData) => {
    sharedFile = data.files?.[0] as File | undefined;
    if (shareError) throw shareError;
  },
} });
const fakeDocument = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement: () => { if (createElementThrows) throw new Error('DOM unavailable'); return fakeAnchor; }, body: { appendChild() {} } };
Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument });
Object.defineProperty(globalThis, 'window', { configurable: true, value: {
  addEventListener() {},
  removeEventListener() {},
  setTimeout(callback: () => void, delay: number) {
    assert.equal(delay, 60_000, 'download URLs should remain alive long enough for Safari to consume them');
    scheduledTimers.push(() => { fakeNow += delay; callback(); });
    return scheduledTimers.length;
  },
} });
URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = (url: string) => { revokedUrls.push(url); };
try {
  const mp4 = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'video/mp4' });
  const mp4WithoutMime = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])]);
  assert.equal(await shareOrDownloadVideo({ blob: mp4WithoutMime, mimeType: '', fileName: 'No-Mime' }), 'shared');
  assert.equal(sharedFile?.type, 'video/mp4', 'empty Blob.type must be recovered from the verified ftyp signature');
  const mp4GenericMime = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'application/octet-stream' });
  assert.equal(await shareOrDownloadVideo({ blob: mp4GenericMime, mimeType: '', fileName: 'Generic-Mime' }), 'shared');
  assert.equal(sharedFile?.type, 'video/mp4', 'generic Blob MIME must be recovered from the verified container');

  const navigatorWithShareOnly = { share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigatorWithShareOnly });
  assert.equal(await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Share-Only' }), 'shared',
    'try native file sharing when canShare is unavailable');

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: async () => { throw new Error('share unavailable'); },
  } });
  assert.equal(await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Share-Failed' }), 'downloaded');
  assert.equal(clickedDownload, 'Share-Failed.mp4', 'non-cancellation share errors must use the download fallback');

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: async () => { throw new DOMException('cancelled', 'AbortError'); },
  } });
  await assert.rejects(shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Cancelled' }), (error: Error) => error.name === 'AbortError');
  assert.equal(clickedDownload, 'Share-Failed.mp4', 'user cancellation must not trigger a download');

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
    share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; },
  } });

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
  assert.ok(scheduledTimers.length > 0);
  scheduledTimers.forEach((callback) => callback());
  assert.ok(revokedUrls.length > 0 && revokedUrls.every((url) => url === 'blob:test'),
    'every temporary download URL must eventually be revoked');
  const mislabeledWebm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'video/mp4' });
  await assert.rejects(shareOrDownloadVideo({ blob: mislabeledWebm, mimeType: 'video/mp4', fileName: 'Bad' }), /Container/);
  canShareThrows = false;
  shareAllowed = true;
  let immediateShareCalled = false;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    share: async () => { immediateShareCalled = true; },
  } });
  const activationPreservingShare = shareOrDownloadVideo({
    blob: mp4WithoutMime, mimeType: 'video/mp4', fileName: 'Gesture', containerVerified: true,
  });
  assert.equal(immediateShareCalled, true, 'verified-container native share is invoked synchronously before the first await');
  assert.equal(await activationPreservingShare, 'shared');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
    share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; },
  } });

  // Large payloads are passed to File as Blob parts; the helper only reads
  // the small container header and preserves the complete payload size.
  const largeBytes = new Uint8Array(24 * 1024 * 1024);
  largeBytes.set([0, 0, 0, 24, 102, 116, 121, 112]);
  const largeMp4 = new Blob([largeBytes], { type: 'video/mp4' });
  assert.equal(await shareOrDownloadVideo({ blob: largeMp4, mimeType: 'video/mp4', fileName: 'Large', containerVerified: true }), 'shared');
  assert.equal(sharedFile?.size, largeMp4.size, 'large file size is preserved for Web Share');
  assert.equal(sharedFile?.type, 'video/mp4');

  // Failed anchor creation/activation must not keep an unused large Blob URL alive.
  shareAllowed = false;
  createElementThrows = true;
  const timerCountBeforeDomFailure = scheduledTimers.length;
  const revokeCountBeforeDomFailure = revokedUrls.length;
  await assert.rejects(shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Dom-Failure' }), /DOM unavailable/);
  assert.equal(scheduledTimers.length, timerCountBeforeDomFailure, 'failed anchor creation must not schedule a delayed lease');
  assert.equal(revokedUrls.length, revokeCountBeforeDomFailure + 1, 'failed anchor creation immediately releases its URL');
  createElementThrows = false;

  clickThrows = true;
  const revokeCountBeforeClickFailure = revokedUrls.length;
  await assert.rejects(shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Click-Failure' }), /activation failure/);
  assert.equal(revokedUrls.length, revokeCountBeforeClickFailure + 1, 'a thrown anchor.click immediately releases the unused URL');
  clickThrows = false;

  const beforeExactlyOnce = revokedUrls.length;
  const timerCountBeforeSuccess = scheduledTimers.length;
  assert.equal(await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'Delayed' }), 'downloaded');
  assert.equal(scheduledTimers.length, timerCountBeforeSuccess + 1);
  const delayedDownloadRevoke = scheduledTimers.at(-1)!;
  assert.equal(revokedUrls.length, beforeExactlyOnce, 'download URL remains valid until delayed cleanup runs');
  delayedDownloadRevoke();
  assert.equal(revokedUrls.length, beforeExactlyOnce + 1);
  delayedDownloadRevoke();
  assert.equal(revokedUrls.length, beforeExactlyOnce + 1, 'duplicate delayed timer callbacks revoke the download URL exactly once');

  // A File constructor failure must preserve the video via the download path.
  const NativeFile = globalThis.File;
  Object.defineProperty(globalThis, 'File', { configurable: true, value: class BrokenFile { constructor() { throw new Error('synthetic File allocation failure'); } } });
  shareAllowed = true;
  const beforeFileFallback = scheduledTimers.length;
  assert.equal(await shareOrDownloadVideo({ blob: mp4, mimeType: 'video/mp4', fileName: 'File-Failure' }), 'downloaded');
  assert.equal(clickedDownload, 'File-Failure.mp4');
  assert.equal(scheduledTimers.length, beforeFileFallback + 1, 'File construction failure falls back to a delayed-revocation download');
  Object.defineProperty(globalThis, 'File', { configurable: true, value: NativeFile });
  scheduledTimers.at(-1)?.();
  assert.equal(revokedUrls.at(-1), 'blob:test');
  console.log('videoExport: container-based MIME recovery, native share, canShare-less Safari fallback, cancellation, download fallback, and object-URL revocation checks passed');
} finally {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  URL.createObjectURL = originalCreateObjectURL; URL.revokeObjectURL = originalRevokeObjectURL;
  Object.defineProperty(globalThis, 'File', { configurable: true, value: originalFile });
  Date.now = originalDateNow;
}
