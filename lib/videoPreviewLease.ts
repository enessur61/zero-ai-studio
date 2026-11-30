import type { ObjectUrlLease } from './objectUrlLease.ts';

export type PreviewMediaElement = Pick<HTMLVideoElement, 'pause' | 'removeAttribute' | 'load'>;

/**
 * Detach the exact preview element before releasing its Blob URL.
 * If WebKit refuses to detach or reload the element, retain the lease rather
 * than revoking a URL that a decoder may still reference.
 */
export function releaseVideoPreview(
  video: PreviewMediaElement | null,
  lease: ObjectUrlLease,
  url: string | null | undefined,
): boolean {
  if (!url?.startsWith('blob:') || !video) return false;
  try { video.pause(); } catch { /* pause failure does not prevent explicit source detachment */ }
  try {
    video.removeAttribute('src');
    video.load();
  } catch {
    return false;
  }
  try { return lease.release(url); } catch { return false; }
}
