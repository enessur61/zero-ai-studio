import { scheduleDownloadUrlRevocation } from './videoDownloadLease.ts';

export interface ShareVideoOptions { blob: Blob; mimeType: string; fileName: string; containerVerified?: boolean; }
export type VideoExportAction = 'shared' | 'downloaded';

function isShareCancelled(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  let anchor: HTMLAnchorElement | null = null;
  try {
    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    // click() returning only confirms that the DOM activation was dispatched.
    // It does not confirm that Safari finished, or even accepted, the download.
    anchor.click();
  } catch (error) {
    // No successful activation was dispatched: do not retain a large Blob URL.
    try { URL.revokeObjectURL(objectUrl); } catch { /* browser may already have discarded it */ }
    throw error;
  } finally {
    try { anchor?.remove(); } catch { /* detached anchor cleanup is best-effort */ }
  }

  // Retain the URL after a dispatched click. Safari exposes no download-complete
  // event; lifecycle-aware expiry avoids revoking while its page is suspended.
  scheduleDownloadUrlRevocation(objectUrl, 60_000);
}

export async function shareOrDownloadVideo({ blob, mimeType, fileName, containerVerified = false }: ShareVideoOptions): Promise<VideoExportAction> {
  const blobMime = blob.type.split(';')[0].trim().toLowerCase();
  const declaredMime = blobMime.startsWith('video/') ? blobMime : '';
  let detectedMime = '';
  if (containerVerified) {
    // Film Director passes this only after the compositor has inspected the
    // actual container bytes. Keep this branch synchronous so navigator.share
    // is invoked while Safari's transient user activation is still available.
    detectedMime = mimeType.split(';')[0].trim().toLowerCase();
  } else {
    const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const isMp4Container = header.length >= 8 && String.fromCharCode(...header.slice(4, 8)) === 'ftyp';
    const isWebmContainer = header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
    detectedMime = isMp4Container ? 'video/mp4' : isWebmContainer ? 'video/webm' : '';
  }
  // Blob.type may be empty for MediaRecorder/OPFS snapshots. In the verified
  // path the compositor's byte-level check supplies the authoritative type.
  const actualMime = declaredMime || detectedMime;
  const extension = detectedMime === 'video/mp4' && actualMime === 'video/mp4'
    ? 'mp4'
    : detectedMime === 'video/webm' && actualMime === 'video/webm'
      ? 'webm'
      : '';
  if (!extension || (declaredMime && declaredMime !== detectedMime)) {
    throw new Error(`Videodaten und MIME-Typ passen nicht zu einem unterstützten MP4-/WebM-Container (${declaredMime || detectedMime || mimeType || 'unbekannt'}).`);
  }

  const safeBaseName = fileName.replace(/\\.[a-z0-9]+$/i, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'zero-episode';
  const finalFileName = `${safeBaseName}.${extension}`;
  const shareNavigator = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data?: ShareData) => Promise<void> };

  if (typeof File !== 'undefined' && typeof shareNavigator.share === 'function') {
    try {
      const file = new File([blob], finalFileName, { type: actualMime });
      const canShareFiles = typeof shareNavigator.canShare !== 'function'
        || shareNavigator.canShare({ files: [file] });
      if (canShareFiles) {
        try {
          await shareNavigator.share({ files: [file], title: safeBaseName });
          return 'shared';
        } catch (error) {
          if (isShareCancelled(error)) throw error;
          // A native share failure falls back to the browser download.
        }
      }
    } catch (error) {
      if (isShareCancelled(error)) throw error;
      // File construction / canShare failures preserve the rendered video.
    }
  }

  triggerBrowserDownload(blob, finalFileName);
  return 'downloaded';
}
