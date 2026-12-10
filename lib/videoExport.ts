import { MAX_VIDEO_EXPORT_BYTES } from './videoValidation.ts';
import { scheduleDownloadUrlRevocation } from './videoDownloadLease.ts';
import { createSubtitleFile } from './subtitleFile.ts';

export interface ShareVideoOptions {
  blob: Blob;
  mimeType: string;
  fileName: string;
  containerVerified?: boolean;
  videoDecodeVerified?: boolean;
  skipNativeShare?: boolean;
}
export type VideoExportAction = 'shared' | 'download-requested' | 'opened' | 'share-unavailable';

function isShareCancelled(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

export function triggerBrowserDownload(blob: Blob, fileName: string): 'download-requested' | 'opened' {
  const objectUrl = URL.createObjectURL(blob);
  let anchor: HTMLAnchorElement | null = null;
  let supportsDownloadAttribute = false;
  try {
    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    // Property presence detects API support, not whether Safari will honor a
    // particular download. If absent, navigate to the Blob in a new tab so the
    // user can use Safari's native video controls/share menu instead.
    supportsDownloadAttribute = 'download' in anchor;
    if (supportsDownloadAttribute) {
      anchor.download = fileName;
    } else {
      anchor.target = '_blank';
    }
    document.body.appendChild(anchor);
    // click() returning only confirms that the DOM activation was dispatched.
    // It does not confirm that Safari accepted or completed a download.
    anchor.click();
  } catch (error) {
    try { URL.revokeObjectURL(objectUrl); } catch { /* browser may already have discarded it */ }
    throw error;
  } finally {
    try { anchor?.remove(); } catch { /* detached anchor cleanup is best-effort */ }
  }

  // A new-tab media handoff may need more time for the user to reach Safari's
  // share/save controls. No web API confirms that the tab or download finished.
  scheduleDownloadUrlRevocation(objectUrl, supportsDownloadAttribute ? 60_000 : 5 * 60_000);
  return supportsDownloadAttribute ? 'download-requested' : 'opened';
}

/** Keep SRT downloads on the same Blob URL handoff and lifetime policy as video. */
export function downloadVideoSubtitles(srt: string, projectTitle: string): 'download-requested' | 'opened' {
  const { blob, fileName } = createSubtitleFile(srt, projectTitle);
  return triggerBrowserDownload(blob, fileName);
}

export async function shareOrDownloadVideo({
  blob,
  mimeType,
  fileName,
  containerVerified = false,
  videoDecodeVerified = false,
  skipNativeShare = false,
}: ShareVideoOptions): Promise<VideoExportAction> {
  if (!videoDecodeVerified) throw new Error('Videoübergabe gesperrt: Safari-Decodierung wurde nicht erfolgreich bestätigt.');
  if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > MAX_VIDEO_EXPORT_BYTES) throw new Error('Videoübergabe gesperrt: ungültige Dateigröße oder 220-MiB-Limit überschritten.');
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
  const actualMime = declaredMime || detectedMime;
  const extension = detectedMime === 'video/mp4' && actualMime === 'video/mp4'
    ? 'mp4'
    : detectedMime === 'video/webm' && actualMime === 'video/webm'
      ? 'webm'
      : '';
  if (!extension || (declaredMime && declaredMime !== detectedMime)) {
    throw new Error(`Videodaten und MIME-Typ passen nicht zu einem unterstützten MP4-/WebM-Container (${declaredMime || detectedMime || mimeType || 'unbekannt'}).`);
  }

  const safeBaseName = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'zero-episode';
  const finalFileName = `${safeBaseName}.${extension}`;
  const shareNavigator = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
    share?: (data?: ShareData) => Promise<void>;
  };

  // File sharing is attempted only when the browser explicitly confirms that
  // this File can be shared. Older iOS versions expose navigator.share for
  // text/URLs but do not support file payloads. An absent canShare must not
  // trigger an async share failure followed by a gesture-less fake download.
  if (!skipNativeShare && typeof File !== 'undefined') {
    try {
      // Read capability methods inside the guarded block: embedded WebKit
      // wrappers can expose throwing getters, not just throwing functions.
      const share = shareNavigator.share;
      const canShare = shareNavigator.canShare;
      if (typeof share === 'function' && typeof canShare === 'function') {
        const file = new File([blob], finalFileName, { type: actualMime });
        if (canShare.call(shareNavigator, { files: [file] })) {
          try {
            await share.call(shareNavigator, { files: [file], title: safeBaseName });
            return 'shared';
          } catch (error) {
            if (isShareCancelled(error)) throw error;
            // NotAllowedError, DataError, InvalidStateError and platform-specific
            // failures must preserve the preview and require a second user tap.
            return 'share-unavailable';
          }
        }
      }
    } catch (error) {
      if (isShareCancelled(error)) throw error;
      // File/canShare/getter failures fall through to the direct Blob URL
      // handoff while this original click still carries transient activation.
    }
  }

  return triggerBrowserDownload(blob, finalFileName);
}
