import type { ObjectUrlLease } from './objectUrlLease.ts';

export type PreviewMediaElement = Pick<
  HTMLVideoElement,
  'pause' | 'removeAttribute' | 'setAttribute' | 'getAttribute' | 'load' | 'currentSrc' | 'addEventListener' | 'removeEventListener'
>;

// Pending teardown is keyed by the exact media element and URL. Deferring the
// detach by one microtask lets React StrictMode's setup-cleanup-setup replay
// retain the same preview before any DOM/media mutation occurs.
const pendingDetach = new WeakMap<PreviewMediaElement, Map<string, () => void>>();

function clearPending(video: PreviewMediaElement, url: string, callback: () => void): void {
  const urls = pendingDetach.get(video);
  if (urls?.get(url) === callback) {
    urls.delete(url);
    if (urls.size === 0) pendingDetach.delete(video);
  }
  try { video.removeEventListener('emptied', callback); } catch { /* detached WebKit element */ }
}

/** Reacquire a preview during effect setup; cancels StrictMode's simulated cleanup. */
export function retainVideoPreview(video: PreviewMediaElement | null, lease: ObjectUrlLease, url: string | null | undefined): boolean {
  if (!video || !url?.startsWith('blob:')) return false;
  const pending = pendingDetach.get(video)?.get(url);
  if (pending) clearPending(video, url, pending);
  lease.adopt(url);
  try {
    if (video.getAttribute('src') !== url) {
      video.setAttribute('src', url);
      video.load();
    }
  } catch { return false; }
  return true;
}

/**
 * Schedule source detachment after the current React effect flush. A StrictMode
 * replay or a replacement effect can reacquire the same URL before this
 * microtask runs. Once detachment starts, retain() cancels the exact listener
 * and restores the source; revocation waits for currentSrc to become empty.
 */
export function releaseVideoPreview(video: PreviewMediaElement | null, lease: ObjectUrlLease, url: string | null | undefined): boolean {
  if (!url?.startsWith('blob:') || !video || !lease.has(url)) return false;
  const existing = pendingDetach.get(video);
  if (existing?.has(url)) return false;
  // The captured element may already display a newer React preview. Never
  // detach that newer source while cleaning up the previous URL.
  try {
    if (video.getAttribute('src') !== url && video.currentSrc !== url) return lease.release(url);
  } catch { return false; }
  let listenerInstalled = false;
  const stillPending = () => pendingDetach.get(video)?.get(url) === onEmptied;
  const referencesUrl = () => {
    try { return video.getAttribute('src') === url || video.currentSrc === url; }
    catch { return true; }
  };
  const ownsSource = () => {
    try { return video.getAttribute('src') === url; } catch { return false; }
  };
  const onEmptied = () => {
    // removeEventListener can fail on detached WebKit elements. The identity
    // token prevents such a stale callback from revoking a subsequently retained URL.
    if (!stillPending() || referencesUrl()) return;
    if (listenerInstalled) clearPending(video, url, onEmptied);
    else {
      const urls = pendingDetach.get(video);
      if (urls?.get(url) === onEmptied) {
        urls.delete(url);
        if (urls.size === 0) pendingDetach.delete(video);
      }
    }
    if (referencesUrl()) return;
    try { lease.release(url); } catch { /* ownership relinquished; never retry a revoke */ }
  };
  const urls = existing ?? new Map<string, () => void>();
  urls.set(url, onEmptied);
  pendingDetach.set(video, urls);
  void Promise.resolve().then(() => {
    if (!stillPending()) return;
    if (!referencesUrl()) { onEmptied(); return; }
    try {
      video.addEventListener('emptied', onEmptied);
      listenerInstalled = true;
    } catch {
      // Without a listener there is no safe asynchronous proof of detachment.
      // Retain the Blob lease rather than guessing or revoking a live source.
      const urls = pendingDetach.get(video);
      if (urls?.get(url) === onEmptied) {
        urls.delete(url);
        if (urls.size === 0) pendingDetach.delete(video);
      }
      return;
    }
    if (!stillPending()) {
      try { video.removeEventListener('emptied', onEmptied); } catch { /* stale callback is inert */ }
      return;
    }
    if (!ownsSource()) { onEmptied(); return; }
    try { video.pause(); } catch { /* continue detaching */ }
    if (!stillPending() || !ownsSource()) { onEmptied(); return; }
    try { video.removeAttribute('src'); } catch { /* keep listener for a later detach event */ }
    if (!stillPending()) return;
    // Never call load() on a replacement source installed during detachment.
    try { if (video.getAttribute('src') === null) video.load(); } catch { /* currentSrc/event still decide release */ }
    onEmptied();
  });
  return true;
}