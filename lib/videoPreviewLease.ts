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
  try { video.removeEventListener('emptied', callback); } catch { /* detached WebKit element */ }
  const urls = pendingDetach.get(video);
  if (urls?.get(url) === callback) {
    urls.delete(url);
    if (urls.size === 0) pendingDetach.delete(video);
  }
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
  let started = false;
  const onEmptied = () => {
    if (video.currentSrc !== '') return;
    clearPending(video, url, onEmptied);
    try { lease.release(url); } catch { /* ownership relinquished; never retry a revoke */ }
  };
  const urls = existing ?? new Map<string, () => void>();
  urls.set(url, onEmptied);
  pendingDetach.set(video, urls);
  void Promise.resolve().then(() => {
    if (pendingDetach.get(video)?.get(url) !== onEmptied) return;
    started = true;
    try {
      video.addEventListener('emptied', onEmptied);
      try { video.pause(); } catch { /* continue detaching */ }
      video.removeAttribute('src');
      video.load();
    } catch {
      clearPending(video, url, onEmptied);
      return;
    }
    if (video.currentSrc === '') onEmptied();
  });
  // The pending token is intentionally retained until emptied or reacquired.
  void started;
  return true;
}