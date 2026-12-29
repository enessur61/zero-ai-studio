import { MAX_VIDEO_EXPORT_BYTES } from './videoValidation.ts';
export interface BrowserVideoDecodeResult {
  videoUrl: string; durationSec: number; width: number; height: number;
  decodedFrames: number; checkedTimesSec: number[]; audioTrackDetected: boolean | null; audioPlaybackVerified: false;
}
export interface BrowserVideoDecodeLifecycle {
  document?: EventTarget & { visibilityState?: string };
  window?: EventTarget;
}
export interface BrowserVideoDecodeOptions {
  videoPresentationStartSec?: number;
  videoPresentationEndSec?: number;
  timeoutMs?: number;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  createVideoElement?: () => HTMLVideoElement;
  lifecycle?: BrowserVideoDecodeLifecycle;
}
interface VideoFrameMetadataLike { mediaTime: number; presentedFrames?: number; }
type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: VideoFrameMetadataLike) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};
function abortReason(signal?: AbortSignal): Error {
  return signal?.reason instanceof Error ? signal.reason : new DOMException('MP4-Decodierprüfung abgebrochen.', 'AbortError');
}
function mediaError(video: HTMLVideoElement): Error {
  const error = video.error;
  return new Error('Safari konnte das MP4 nicht decodieren: ' + (error?.message || (error?.code ? 'MediaError-Code ' + error.code : 'unbekannter MediaError')));
}
/** WebKit sometimes rejects a local URL before reading its first byte, even
 * when that exact Blob just played. Only this empty, source-level error
 * permits a bounded reopen. A decode failure or a different URL never does. */
export function mayReopenLocalVideo(video: HTMLVideoElement, url: string): boolean {
  return url.startsWith('blob:') && video.src === url && video.readyState === 0 &&
    video.error?.code === 4 && !video.error.message;
}

async function openLocalVideo(video: HTMLVideoElement, url: string, timeoutMs: number, signal: AbortSignal) {
  // Both attempts and both readiness stages share the same deadline.
  // Retain the same URL and all frame checks when reopening.
  const deadline = performance.now() + timeoutMs;
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw abortReason(signal);
    const gate = new AbortController();
    const abort = () => gate.abort(abortReason(signal));
    const stalled = new Error('Das lokale MP4 hat noch keine Daten geliefert.');
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let progressed = false;
    const onProgress = () => { progressed = true; };
    signal.addEventListener('abort', abort, { once: true });
    try {
      video.addEventListener('progress', onProgress, { once: true });
      // WebKit can race a full download against parsing a local MP4's
      // sample table. Let the browser read the index before buffering.
      video.preload = 'metadata';
      video.src = url;
      video.load();
      const remaining = Math.max(0, deadline - performance.now());
      // Some WebKit loads never emit either metadata or an error. Reopen
      // only an untouched local source, with half the original time left.
      if (!attempt && url.startsWith('blob:')) {
        watchdog = setTimeout(() => {
          if (!progressed && !video.error && video.src === url && video.currentSrc === url &&
              video.readyState === 0 && video.networkState === 2 && !video.buffered.length) {
            gate.abort(stalled);
          }
        }, remaining / 2);
      }
      await waitForMediaCondition(video, () => video.readyState >= 1, 'loadedmetadata', remaining, gate.signal);
      clearTimeout(watchdog);
      if (gate.signal.aborted) throw abortReason(gate.signal);
      if (video.readyState < 3) video.preload = 'auto';
      await waitForMediaCondition(video, () => video.readyState >= 3, 'canplay',
        Math.max(0, deadline - performance.now()), gate.signal);
      return;
    } catch (error) {
      if (signal.aborted) throw abortReason(signal);
      if (attempt || performance.now() >= deadline || (error !== stalled && !mayReopenLocalVideo(video, url))) throw error;
    } finally {
      clearTimeout(watchdog);
      video.removeEventListener('progress', onProgress);
      signal.removeEventListener('abort', abort);
      gate.abort();
    }
    if (signal.aborted) throw abortReason(signal);
    video.removeAttribute('src');
    video.load();
  }
}
/** Fail closed if Safari backgrounds or hides the page while validation is pending. */
function createLifecycleSignal(externalSignal: AbortSignal | undefined, lifecycle: BrowserVideoDecodeLifecycle | undefined): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const doc = lifecycle?.document ?? (typeof document !== 'undefined' ? document : undefined);
  const win = lifecycle?.window ?? (typeof window !== 'undefined' ? window : undefined);
  const onExternalAbort = () => controller.abort(abortReason(externalSignal));
  const onHidden = () => {
    if (doc?.visibilityState === 'hidden') controller.abort(new DOMException('MP4-Decodierprüfung wegen Safari-Hintergrundwechsel abgebrochen.', 'AbortError'));
  };
  const onPageHide = () => controller.abort(new DOMException('MP4-Decodierprüfung wegen Safari-pagehide abgebrochen.', 'AbortError'));
  if (externalSignal?.aborted) onExternalAbort();
  else externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  doc?.addEventListener('visibilitychange', onHidden);
  win?.addEventListener('pagehide', onPageHide);
  if (doc?.visibilityState === 'hidden') onHidden();
  return { signal: controller.signal, dispose: () => {
    externalSignal?.removeEventListener('abort', onExternalAbort);
    doc?.removeEventListener('visibilitychange', onHidden);
    win?.removeEventListener('pagehide', onPageHide);
  }};
}
function waitForMediaCondition(video: HTMLVideoElement, condition: () => boolean, eventName: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  if (video.error) return Promise.reject(mediaError(video));
  if (condition()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      video.removeEventListener(eventName, onReady); video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve();
    };
    const onReady = () => {
      if (signal?.aborted) finish(abortReason(signal));
      else if (video.error) finish(mediaError(video));
      else if (condition()) finish();
    };
    const onError = () => finish(mediaError(video));
    const onAbort = () => finish(abortReason(signal));
    const timer = setTimeout(() => finish(new Error('Safari-Decodierprüfung: Timeout bei ' + eventName + '.')), timeoutMs);
    video.addEventListener(eventName, onReady); video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true }); onReady();
  });
}
function playMutedVideo(video: HTMLVideoElement, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  if (video.error) return Promise.reject(mediaError(video));
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      video.removeEventListener('error', onError); signal?.removeEventListener('abort', onAbort);
      if (error) { try { video.pause(); } catch { /* best effort */ } reject(error); } else resolve();
    };
    const onAbort = () => finish(abortReason(signal));
    const onError = () => finish(mediaError(video));
    const timer = setTimeout(() => finish(new Error('Safari-Decodierprüfung: video.play() wurde nicht rechtzeitig freigegeben.')), timeoutMs);
    video.addEventListener('error', onError); signal?.addEventListener('abort', onAbort, { once: true });
    try {
      // The native promise may never settle while Safari is suspended. Bound our wait;
      // if it resolves after timeout/abort, pause again so playback cannot restart.
      Promise.resolve(video.play()).then(
        () => {
          if (settled) { try { video.pause(); } catch { /* late resolution after teardown */ } }
          else if (video.error) finish(mediaError(video));
          else finish();
        },
        error => finish(error instanceof Error ? error : new Error('Safari hat die stumme Inline-Wiedergabe abgelehnt.')),
      );
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Safari hat die stumme Inline-Wiedergabe abgelehnt.'));
    }
  });
}
const FRAME_TOLERANCE_SEC = 0.9;
function waitForDecodedFrame(video: VideoWithFrameCallback, targetTime: number, timeoutMs: number, signal: AbortSignal, tolerance: number, previousTarget?: number): Promise<number> {
  if (typeof video.requestVideoFrameCallback !== 'function') return Promise.reject(new Error('Safari stellt requestVideoFrameCallback nicht bereit; eine echte Frame-Decodierprüfung ist nicht möglich.'));
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  if (video.error) return Promise.reject(mediaError(video));
  return new Promise((resolve, reject) => {
    let settled = false; let callbackId: number | undefined;
    const finish = (error?: Error, mediaTime?: number) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (callbackId !== undefined) { try { video.cancelVideoFrameCallback?.(callbackId); } catch { /* may already be dispatched */ } }
      video.removeEventListener('error', onError); signal?.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve(mediaTime ?? Number.NaN);
    };
    const onError = () => finish(mediaError(video));
    const onAbort = () => finish(abortReason(signal));
    const timer = setTimeout(() => finish(new Error('Safari-Decodierprüfung: Kein decodierter Videoframe bei ' + targetTime.toFixed(2) + ' s innerhalb des Zeitlimits.')), timeoutMs);
    video.addEventListener('error', onError); signal?.addEventListener('abort', onAbort, { once: true });
    let attempts = 0;
    let discardedStartupFrame: number | undefined;
    const request = () => {
      if (settled) return;
      const currentAttempt = ++attempts;
      const requestedCallbackId = video.requestVideoFrameCallback!((_now, metadata) => {
        if (settled || currentAttempt !== attempts) return; // Ignore previously queued callbacks.
        if (signal?.aborted) { finish(abortReason(signal)); return; }
        if (video.error) { finish(mediaError(video)); return; }
        if (!Number.isFinite(metadata.mediaTime) || metadata.mediaTime < 0 || metadata.mediaTime >= video.duration + 0.05) {
          finish(new Error('Safari lieferte einen ungültigen Video-Frame-Zeitstempel.')); return;
        }
        if (discardedStartupFrame !== undefined &&
            (!Number.isSafeInteger(metadata.presentedFrames) || metadata.presentedFrames! <= discardedStartupFrame)) {
          finish(new Error('Safari hat nach dem Start kein neues Videobild bestätigt.')); return;
        }
        if (Math.abs(metadata.mediaTime - targetTime) > tolerance) {
          // On reopening an MP4, WebKit can hand off a pre-seek sample
          // (observed 1.25s at 0.065s). Allow one fresh presentation only
          // while the first seek is settled and the playhead is on target.
          const startupSample = previousTarget === undefined && attempts === 1 &&
            (metadata.presentedFrames === 1 || metadata.presentedFrames === 2) &&
            !video.seeking && Math.abs(video.currentTime - targetTime) <= 0.15 && metadata.mediaTime > targetTime;
          // WebKit can queue more than one frame from the previous probe.
          // Discard those frames only after the playhead has actually moved.
          // The new sample must still meet its own tolerance and deadline.
          const previousSample = previousTarget !== undefined && attempts < 4 && !video.seeking &&
            Math.abs(video.currentTime - targetTime) <= tolerance && metadata.mediaTime < targetTime &&
            Math.abs(metadata.mediaTime - previousTarget) <= FRAME_TOLERANCE_SEC;
          if (startupSample || previousSample) {
            if (startupSample) discardedStartupFrame = metadata.presentedFrames;
            try { request(); }
            catch (error) { finish(error instanceof Error ? error : new Error('Frameprüfung fehlgeschlagen.')); }
            return;
          }
          finish(new Error('Safari decodierte bei ' + targetTime.toFixed(2) + ' s stattdessen einen Frame bei ' + metadata.mediaTime.toFixed(2) + ' s.')); return;
        }
        finish(undefined, metadata.mediaTime);
      });
      // Handle synchronous callbacks and aborts that occur during registration.
      if (settled || currentAttempt !== attempts) {
        try { video.cancelVideoFrameCallback?.(requestedCallbackId); } catch { /* already dispatched */ }
      } else {
        callbackId = requestedCallbackId;
      }
    };
    try { request(); } catch (error) {
      finish(error instanceof Error ? error : new Error('requestVideoFrameCallback fehlgeschlagen.'));
    }
  });
}
/** The original Blob is passed to one object URL; no full-file ArrayBuffer copy is made. The URL transfers to the caller only on success. */
export async function verifyBrowserVideoDecode(blob: Blob, expectedDurationSec: number, externalSignal?: AbortSignal, options: BrowserVideoDecodeOptions = {}): Promise<BrowserVideoDecodeResult> {
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error('MP4-Decodierprüfung benötigt einen nichtleeren Video-Blob.');
  if (blob.size > MAX_VIDEO_EXPORT_BYTES) throw new Error('MP4 überschreitet das harte 220-MiB-Exportlimit vor der Safari-Decodierung.');
  if (!Number.isFinite(expectedDurationSec) || expectedDurationSec <= 0 || expectedDurationSec > 1200) throw new Error('MP4-Decodierprüfung erhielt eine ungültige erwartete Dauer.');
  if (externalSignal?.aborted) throw abortReason(externalSignal);
  const lifecycle = createLifecycleSignal(externalSignal, options.lifecycle);
  const signal = lifecycle.signal;
  const createObjectUrl = options.createObjectUrl ?? ((value: Blob) => URL.createObjectURL(value));
  const revokeObjectUrl = options.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));
  const createVideoElement = options.createVideoElement ?? (() => document.createElement('video'));
  const timeoutMs = Math.max(25, Math.min(options.timeoutMs ?? 12000, 30000));
  let video: VideoWithFrameCallback | undefined; let videoUrl: string | undefined; let succeeded = false;
  let attachedProbe = false;
  try {
    if (signal.aborted) throw abortReason(signal);
    videoUrl = createObjectUrl(blob);
    // URL allocation is an ownership boundary: an allocator may synchronously
    // trigger cancellation. Do not construct or attach a decoder after it wins.
    if (signal.aborted) throw abortReason(signal);
    video = createVideoElement() as VideoWithFrameCallback;
    if (signal.aborted) throw abortReason(signal);
    video.muted = true; video.defaultMuted = true;
    video.playsInline = true; video.autoplay = false; video.controls = false;
    video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
    // A detached element can stop receiving presented-frame callbacks in
    // WebKit. Give only our own muted probe a tiny in-viewport paint surface.
    if (!options.createVideoElement && video.ownerDocument?.body && !video.isConnected) {
      video.setAttribute('aria-hidden', 'true');
      video.tabIndex = -1;
      video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:1';
      video.ownerDocument.body.appendChild(video);
      attachedProbe = true;
    }
    await openLocalVideo(video, videoUrl, timeoutMs, signal);
    if (signal.aborted) throw abortReason(signal);
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('Safari meldet keine endliche MP4-Metadaten-Dauer.');
    if (!video.videoWidth || !video.videoHeight) throw new Error('Safari meldet ungültige oder fehlende MP4-Videodimensionen.');
    const durationTolerance = Math.max(0.75, expectedDurationSec * 0.001);
    if (Math.abs(video.duration - expectedDurationSec) > durationTolerance) {
      throw new Error('Safari-MP4-Dauer (' + video.duration.toFixed(3) + ' s) weicht von der Renderdauer (' + expectedDurationSec.toFixed(3) + ' s) ab.');
    }
    const duration = video.duration;
    const videoStart = Math.max(0, options.videoPresentationStartSec ?? 0);
    const videoEnd = Math.min(duration, options.videoPresentationEndSec ?? duration);
    const videoSpan = videoEnd - videoStart;
    if (!Number.isFinite(videoSpan) || videoSpan <= 0) throw new Error('Das MP4 besitzt kein gültiges Intervall für die Bildprüfung.');
    const tailMargin = options.videoPresentationEndSec === undefined ? 0.05 : 0.16;
    const targets = [
      videoStart + Math.min(0.05, videoSpan / 10),
      videoStart + videoSpan / 2,
      videoEnd - Math.min(tailMargin, videoSpan / 10),
    ];
    const decodedTimes: number[] = [];
    for (let index = 0; index < targets.length; index++) {
      if (signal.aborted) throw abortReason(signal);
      const target = targets[index];
      if (index > 0 || Math.abs(video.currentTime - target) > 0.02) {
        video.currentTime = target;
        await waitForMediaCondition(video, () => !video!.seeking && Math.abs(video!.currentTime - target) <= 0.15, 'seeked', timeoutMs, signal);
      }
      if (signal.aborted) throw abortReason(signal);
      if (video.error) throw mediaError(video);
      const probe = new AbortController();
      const abortProbe = () => probe.abort(abortReason(signal));
      signal.addEventListener('abort', abortProbe, { once: true });
      if (signal.aborted) abortProbe();
      try {
        // The last frame may be presented before the native play promise
        // resolves. Subscribe first and require both pieces of evidence.
        const frame = waitForDecodedFrame(video, target, timeoutMs, probe.signal, index === 2 ? 0.25 : FRAME_TOLERANCE_SEC, targets[index - 1]);
        const [mediaTime] = await Promise.all([frame, playMutedVideo(video, timeoutMs, probe.signal)]);
        decodedTimes.push(mediaTime);
      } finally {
        signal.removeEventListener('abort', abortProbe);
        probe.abort();
        try { video.pause(); } catch { /* best effort */ }
      }
    }
    if (signal.aborted) throw abortReason(signal);
    if (decodedTimes.length !== 3) throw new Error('Safari hat nicht alle drei erforderlichen Videoframes decodiert.');
    if (video.error) throw mediaError(video);
    let audioTrackDetected: boolean | null = null;
    try {
      const audioTracks = (video as HTMLVideoElement & { audioTracks?: { length: number } }).audioTracks;
      if (audioTracks && Number.isFinite(audioTracks.length)) audioTrackDetected = audioTracks.length > 0;
    } catch { /* Optional diagnostic API can be absent or throw. */ }
    // A final abort can race the optional audio-track diagnostic after the
    // third frame. Ownership transfers only after this last synchronous gate.
    if (signal.aborted) throw abortReason(signal);
    succeeded = true;
    return { videoUrl, durationSec: duration, width: video.videoWidth, height: video.videoHeight, decodedFrames: decodedTimes.length, checkedTimesSec: decodedTimes, audioTrackDetected, audioPlaybackVerified: false };
  } finally {
    if (video) {
      try { video.pause(); } catch { /* best effort */ }
      try { video.removeAttribute('src'); video.load(); } catch { /* detached/invalidated Safari element */ }
      if (attachedProbe) { try { video.remove(); } catch { /* page already torn down */ } }
    }
    if (!succeeded && videoUrl !== undefined) {
      try { revokeObjectUrl(videoUrl); } catch { /* revoke once, preserve primary error */ }
    }
    lifecycle.dispose();
  }
}
