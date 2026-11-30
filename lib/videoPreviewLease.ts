import type { ObjectUrlLease } from './objectUrlLease.ts';

export type PreviewMediaElement = Pick<
  HTMLVideoElement,
  'pause' | 'removeAttribute' | 'load' | 'currentSrc' | 'addEventListener' | 'removeEventListener'
>;

// One pending detach listener per exact media-element/URL pair. React StrictMode
// may run the same cleanup more than once; it must not stack duplicate handlers.
const pendingDetach = new WeakMap<PreviewMediaElement, Map<string, () => void>>();

function removePendingDetach(video: PreviewMediaElement, url: string, callback: () => void): void {
  try { video.removeEventListener('emptied', callback); } catch { /* listener cleanup is best-effort on detached WebKit elements */ }
  const urls = pendingDetach.get(video);
  if (urls?.get(url) === callback) {
    urls.delete(url);
    if (urls.size === 0) pendingDetach.delete(video);
  }
}

/**
 * Detach the captured preview element before releasing its Blob URL.
 * removeAttribute()/load() returning without throwing is not sufficient proof
 * on WebKit: keep the lease until currentSrc is empty, using the native
 * emptied event instead of a timing guess or cleanup timeout.
 */
export function releaseVideoPreview(
  video: PreviewMediaElement | null,
  lease: ObjectUrlLease,
  url: string | null | undefined,
): boolean {
  if (!url?.startsWith('blob:') || !video || !lease.has(url)) return false;

  const pending = pendingDetach.get(video);
  if (pending?.has(url)) return false;

  const onEmptied = () => {
    if (video.currentSrc !== '') return;
    removePendingDetach(video, url, onEmptied);
    try { lease.release(url); } catch { /* detached; do not make an unsafe retry */ }
  };

  try {
    video.addEventListener('emptied', onEmptied);
    const urls = pendingDetach.get(video) ?? new Map<string, () => void>();
    urls.set(url, onEmptied);
    pendingDetach.set(video, urls);
    try { video.pause(); } catch { /* continue with source detachment */ }
    video.removeAttribute('src');
    video.load();
  } catch {
    removePendingDetach(video, url, onEmptied);
    return false;
  }

  if (video.currentSrc === '') {
    removePendingDetach(video, url, onEmptied);
    if (!lease.has(url)) return true; // the emptied event may have fired synchronously in load()
    try { return lease.release(url); } catch { return false; }
  }
  return false;
}