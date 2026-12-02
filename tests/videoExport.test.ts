import assert from 'node:assert/strict';
import { shareOrDownloadVideo } from '../lib/videoExport.ts';
const originalNavigator = globalThis.navigator, originalDocument = globalThis.document, originalWindow = globalThis.window;
const originalCreateObjectURL = URL.createObjectURL, originalRevokeObjectURL = URL.revokeObjectURL;
const originalFile = globalThis.File, originalDateNow = Date.now;
let fakeNow = 0;
Date.now = () => fakeNow;
let clickedDownload = '', openedTarget = '', sharedFile: File | undefined, shareAllowed = true, canShareThrows = false, createElementThrows = false, supportsDownloadAttribute = true;
let shareError: Error | undefined;
const revokedUrls: string[] = [];
const scheduledTimers: Array<() => void> = [];
let clickThrows = false, silentClickBlocked = false, clickCount = 0;
const fakeAnchor = { href: '', download: '', target: '', rel: '', style: { display: '' }, click() { clickCount += 1; if (clickThrows) throw new Error('synthetic download activation failure'); if (!silentClickBlocked) clickedDownload = this.download; openedTarget = this.target; }, remove() {} };
const fakeAnchorWithoutDownload = { href: '', target: '', rel: '', style: { display: '' }, click() { clickCount += 1; if (clickThrows) throw new Error('synthetic open activation failure'); openedTarget = this.target; }, remove() {} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
  share: async (data: ShareData) => {
    sharedFile = data.files?.[0] as File | undefined;
    if (shareError) throw shareError;
  },
} });
const fakeDocument = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement: () => { if (createElementThrows) throw new Error('DOM unavailable'); return supportsDownloadAttribute ? fakeAnchor : fakeAnchorWithoutDownload; }, body: { appendChild() {} } };
Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument });
Object.defineProperty(globalThis, 'window', { configurable: true, value: {
  addEventListener() {},
  removeEventListener() {},
  setTimeout(callback: () => void, delay: number) {
    assert.ok(delay === 60_000 || delay === 300_000, 'download URLs use a bounded lease; opened-tab fallback gets a longer handoff window');
    scheduledTimers.push(() => { fakeNow += delay; callback(); });
    return scheduledTimers.length;
  },
} });
URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = (url: string) => { revokedUrls.push(url); };
try {
  const mp4 = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'video/mp4' });
  const mp4WithoutMime = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])]);
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4WithoutMime, mimeType: '', fileName: 'No-Mime' }), 'shared');
  assert.equal(sharedFile?.type, 'video/mp4', 'empty Blob.type must be recovered from the verified ftyp signature');
  const mp4GenericMime = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'application/octet-stream' });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4GenericMime, mimeType: '', fileName: 'Generic-Mime' }), 'shared');
  assert.equal(sharedFile?.type, 'video/mp4', 'generic Blob MIME must be recovered from the verified container');

  const navigatorWithShareOnly = { share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigatorWithShareOnly });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Share-Only' }), 'download-requested',
    'do not attempt asynchronous file sharing when canShare(files) is unavailable');
  assert.equal(clickedDownload, 'Share-Only.mp4');

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: async () => { throw new Error('share unavailable'); },
  } });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Share-Failed' }), 'share-unavailable');
  assert.equal(clickedDownload, 'Share-Only.mp4', 'a rejected async share must not fire a gesture-less download');
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Share-Failed', containerVerified: true, skipNativeShare: true }), 'download-requested');
  assert.equal(clickedDownload, 'Share-Failed.mp4', 'an explicit second user action can use the download fallback');

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: async () => { throw new DOMException('cancelled', 'AbortError'); },
  } });
  await assert.rejects(shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Cancelled' }), (error: Error) => error.name === 'AbortError');
  assert.equal(clickedDownload, 'Share-Failed.mp4', 'user cancellation must not trigger a download');

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
    share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; },
  } });

  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Film' }), 'shared');
  assert.equal(sharedFile?.name, 'Film.mp4'); assert.equal(sharedFile?.type, 'video/mp4');
  await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Film.mp4' });
  assert.equal(sharedFile?.name, 'Film.mp4');
  shareAllowed = false;
  const webm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x93])], { type: 'video/webm' });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: webm, mimeType: 'video/webm', fileName: 'Film' }), 'download-requested');
  assert.equal(clickedDownload, 'Film.webm');
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: webm, mimeType: 'video/mp4', fileName: 'Wrong' }), 'download-requested');
  assert.equal(clickedDownload, 'Wrong.webm');
  shareAllowed = true; canShareThrows = true;
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Fallback' }), 'download-requested');
  assert.equal(clickedDownload, 'Fallback.mp4');
  assert.ok(scheduledTimers.length > 0);
  scheduledTimers.forEach((callback) => callback());
  assert.ok(revokedUrls.length > 0 && revokedUrls.every((url) => url === 'blob:test'),
    'every temporary download URL must eventually be revoked');
  const mislabeledWebm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'video/mp4' });
  await assert.rejects(shareOrDownloadVideo({ videoDecodeVerified: true, blob: mislabeledWebm, mimeType: 'video/mp4', fileName: 'Bad' }), /Container/);
  canShareThrows = false;
  shareAllowed = true;
  // Native share failures that are not cancellations preserve a retry path.
  for (const name of ['NotAllowedError', 'DataError', 'InvalidStateError']) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      canShare: () => true,
      share: async () => { throw new DOMException('native share failed', name); },
    } });
    assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: name, containerVerified: true }), 'share-unavailable',
      name + ' must not be mistaken for user cancellation or trigger a synthetic download');
  }

  // A throwing canShare getter is equivalent to an unavailable capability.
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    get canShare() { throw new Error('canShare getter failed'); },
    share: async () => { throw new Error('must not be called'); },
  } });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'CanShare-Getter', containerVerified: true }), 'download-requested');

  // A pending share resolves after project/UI changes; the component identity
  // guard prevents this late result from mutating a newer export.
  let resolveDelayedShare!: () => void;
  let delayedShareStarted = false;
  let delayedShareFile: File | undefined;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: (data: ShareData) => {
      delayedShareStarted = true;
      delayedShareFile = data.files?.[0] as File | undefined;
      return new Promise<void>((resolve) => { resolveDelayedShare = resolve; });
    },
  } });
  const delayedShare = shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Delayed-Share', containerVerified: true });
  assert.equal(delayedShareStarted, true, 'share is invoked synchronously in the user activation task');
  assert.ok(delayedShareFile, 'native share receives a named File before its Promise settles');
  fakeDocument.visibilityState = 'hidden';
  assert.equal(await delayedShareFile!.slice(0, 8).text(), String.fromCharCode(0, 0, 0, 24) + 'ftyp',
    'the share payload remains readable while Safari is simulated as backgrounded and the native Promise is pending');
  fakeDocument.visibilityState = 'visible';
  resolveDelayedShare();
  assert.equal(await delayedShare, 'shared');

  let immediateShareCalled = false;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: async () => { immediateShareCalled = true; },
  } });
  const activationPreservingShare = shareOrDownloadVideo({ videoDecodeVerified: true,
    blob: mp4WithoutMime, mimeType: 'video/mp4', fileName: 'Gesture', containerVerified: true,
  });
  assert.equal(immediateShareCalled, true, 'verified-container native share is invoked synchronously before the first await');
  assert.equal(await activationPreservingShare, 'shared');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => { if (canShareThrows) throw new Error('canShare unavailable'); return shareAllowed; },
    share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; },
  } });

  // A ~179 MB payload approximates the encoded size of a 20-minute iPhone export.
  // Repeated Blob parts avoid allocating a second giant source ArrayBuffer.
  const oneMiBBlob = new Blob([new Uint8Array(1024 * 1024)]);
  const largeMp4 = new Blob([
    new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
    ...Array(171).fill(oneMiBBlob),
  ], { type: 'video/mp4' });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: largeMp4, mimeType: 'video/mp4', fileName: 'Large', containerVerified: true }), 'shared');
  assert.equal(sharedFile?.size, largeMp4.size, 'large file size is preserved for Web Share');
  assert.equal(sharedFile?.type, 'video/mp4');
  let fullBlobArrayBufferCalls = 0;
  Object.defineProperty(largeMp4, 'arrayBuffer', { configurable: true, value: async () => {
    fullBlobArrayBufferCalls += 1;
    throw new Error('full 179 MB Blob arrayBuffer copy must not be requested');
  } });
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: largeMp4, mimeType: 'video/mp4', fileName: 'Large-No-Copy', containerVerified: true }), 'shared');
  assert.equal(fullBlobArrayBufferCalls, 0, 'verified large MP4 sharing must not materialize the complete Blob as an ArrayBuffer');

  // Keep the 179-MiB File payload reachable and readable until a deferred
  // native share settles, including while Safari is backgrounded. Abort must
  // propagate without manufacturing a download fallback.
  let rejectLargePendingShare!: (reason: unknown) => void;
  let pendingLargeFile: File | undefined;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true,
    share: (data: ShareData) => {
      pendingLargeFile = data.files?.[0] as File | undefined;
      return new Promise<void>((_resolve, reject) => { rejectLargePendingShare = reject; });
    },
  } });
  const clicksBeforePendingLargeShare = clickCount;
  const pendingLargeShare = shareOrDownloadVideo({
    videoDecodeVerified: true, blob: largeMp4, mimeType: 'video/mp4',
    fileName: 'Large-Pending', containerVerified: true,
  });
  assert.equal(pendingLargeFile?.size, largeMp4.size, 'native share receives the complete large File payload');
  fakeDocument.visibilityState = 'hidden';
  assert.equal(await pendingLargeFile!.slice(0, 8).text(), String.fromCharCode(0, 0, 0, 24) + 'ftyp',
    'large File header remains readable while native share is pending in background');
  assert.equal(await pendingLargeFile!.slice(-16).size, 16,
    'large File tail remains addressable without reading the full payload');
  rejectLargePendingShare(new DOMException('user cancelled large share', 'AbortError'));
  await assert.rejects(pendingLargeShare, (error: Error) => error.name === 'AbortError');
  fakeDocument.visibilityState = 'visible';
  assert.equal(clickCount, clicksBeforePendingLargeShare, 'aborted native share does not trigger a fallback download');
  pendingLargeFile = undefined;

  const NativeFileForLargeFailure = globalThis.File;
  Object.defineProperty(globalThis, 'File', { configurable: true, value: class LargeFileFailure {
    constructor(parts: BlobPart[]) {
      if (parts.some((part) => part instanceof Blob && part.size >= 100 * 1024 * 1024)) {
        throw new DOMException('synthetic large File allocation failure', 'QuotaExceededError');
      }
    }
  } });
  const clicksBeforeLargeFileFailure = clickCount;
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: largeMp4, mimeType: 'video/mp4', fileName: 'Large-File-Failure', containerVerified: true }), 'download-requested');
  assert.equal(clickCount, clicksBeforeLargeFileFailure + 1, 'large File allocation failure falls back to original Blob URL');
  assert.equal(fullBlobArrayBufferCalls, 0, 'large File fallback must not copy the full Blob into an ArrayBuffer');
  Object.defineProperty(globalThis, 'File', { configurable: true, value: NativeFileForLargeFailure });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => shareAllowed,
    share: async (data: ShareData) => { sharedFile = data.files?.[0] as File | undefined; },
  } });

  // A silent browser-level block cannot be observed by page JavaScript. The
  // result therefore describes only the request, never a confirmed download.
  shareAllowed = false;
  const previousClickCount = clickCount;
  const previousDownload = clickedDownload;
  silentClickBlocked = true;
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Silently-Blocked', containerVerified: true }), 'download-requested');
  assert.equal(clickCount, previousClickCount + 1, 'the anchor activation was dispatched');
  assert.equal(clickedDownload, previousDownload, 'a silent browser-level block is not observable from script');
  silentClickBlocked = false;

  shareAllowed = false;
  const beforeLargeFallbackClicks = clickCount;
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: largeMp4, mimeType: 'video/mp4', fileName: 'Large-Fallback', containerVerified: true }), 'download-requested');
  assert.equal(clickCount, beforeLargeFallbackClicks + 1, 'large Blob fallback dispatches a download anchor');
  assert.equal(clickedDownload, 'Large-Fallback.mp4');
  shareAllowed = true;

  // A browser without the download attribute must open the Blob URL as media
  // instead of pretending that a download was started.
  supportsDownloadAttribute = false;
  shareAllowed = false;
  const beforeOpenFallback = scheduledTimers.length;
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Open-Fallback', containerVerified: true }), 'opened');
  assert.equal(openedTarget, '_blank', 'unsupported download attribute uses a new-tab media handoff');
  assert.equal(scheduledTimers.length, beforeOpenFallback + 1, 'new-tab media handoff keeps a longer bounded Blob URL lease');
  supportsDownloadAttribute = true;
  shareAllowed = true;

  // Failed anchor creation/activation must not keep an unused large Blob URL alive.
  shareAllowed = false;
  createElementThrows = true;
  const timerCountBeforeDomFailure = scheduledTimers.length;
  const revokeCountBeforeDomFailure = revokedUrls.length;
  await assert.rejects(shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Dom-Failure' }), /DOM unavailable/);
  assert.equal(scheduledTimers.length, timerCountBeforeDomFailure, 'failed anchor creation must not schedule a delayed lease');
  assert.equal(revokedUrls.length, revokeCountBeforeDomFailure + 1, 'failed anchor creation immediately releases its URL');
  createElementThrows = false;

  clickThrows = true;
  const revokeCountBeforeClickFailure = revokedUrls.length;
  await assert.rejects(shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Click-Failure' }), /activation failure/);
  assert.equal(revokedUrls.length, revokeCountBeforeClickFailure + 1, 'a thrown anchor.click immediately releases the unused URL');
  clickThrows = false;

  const beforeExactlyOnce = revokedUrls.length;
  const timerCountBeforeSuccess = scheduledTimers.length;
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'Delayed' }), 'download-requested');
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
  assert.equal(await shareOrDownloadVideo({ videoDecodeVerified: true, blob: mp4, mimeType: 'video/mp4', fileName: 'File-Failure' }), 'download-requested');
  assert.equal(clickedDownload, 'File-Failure.mp4');
  assert.equal(scheduledTimers.length, beforeFileFallback + 1, 'File construction failure falls back to a delayed-revocation download');
  Object.defineProperty(globalThis, 'File', { configurable: true, value: NativeFile });
  scheduledTimers.at(-1)?.();
  assert.equal(revokedUrls.at(-1), 'blob:test');
  console.log('videoExport: container MIME recovery, guarded native file share, cancellation, supported/unsupported download attribute, large Blob share/download handoff and URL cleanup passed');
} finally {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  URL.createObjectURL = originalCreateObjectURL; URL.revokeObjectURL = originalRevokeObjectURL;
  Object.defineProperty(globalThis, 'File', { configurable: true, value: originalFile });
  Date.now = originalDateNow;
}

{
  const unverified = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'video/mp4' });
  await assert.rejects(shareOrDownloadVideo({ blob: unverified, mimeType: 'video/mp4', fileName: 'No-Decode' }), /Decodierung/);
  const oversized = new Blob(['small'], { type: 'video/mp4' });
  Object.defineProperty(oversized, 'size', { configurable: true, value: 220 * 1024 * 1024 + 1 });
  await assert.rejects(shareOrDownloadVideo({ videoDecodeVerified: true, blob: oversized, mimeType: 'video/mp4', fileName: 'Too-Large' }), /220-MiB/);
}
