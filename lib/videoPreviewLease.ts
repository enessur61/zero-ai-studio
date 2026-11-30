import type { ObjectUrlLease } from './objectUrlLease.ts';

export type PreviewMediaElement = Pick<HTMLVideoElement, 'pause' | 'removeAttribute' | 'load'>;

/** Detach Safari's media element before releasing the Blob URL lease. Safe to call more than once. */
export function releaseVideoPreview(
  video: PreviewMediaElement | null,
  lease: ObjectUrlLease,
  url: string | null | undefined,
): void {
  if (video) {
    try { video.pause(); } catch { /* already stopped or detached */ }
    try { video.removeAttribute('src'); } catch { /* detached WebKit element */ }
    try { video.load(); } catch { /* source may already be cleared */ }
  }
  try { lease.release(url); } catch { /* lease removes ownership before revocation; cleanup stays idempotent */ }
}
