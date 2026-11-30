export interface ShareVideoOptions { blob: Blob; mimeType: string; fileName: string; }
export type VideoExportAction = 'shared' | 'downloaded';

function isShareCancelled(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    // Revoke only after the browser has had time to begin consuming the URL.
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
}

export async function shareOrDownloadVideo({ blob, mimeType, fileName }: ShareVideoOptions): Promise<VideoExportAction> {
  const actualMime = (blob.type || mimeType || '').split(';')[0].trim().toLowerCase();
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const isMp4Container = header.length >= 8 && String.fromCharCode(...header.slice(4, 8)) === 'ftyp';
  const isWebmContainer = header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  const extension = isMp4Container && actualMime === 'video/mp4' ? 'mp4' : isWebmContainer && actualMime === 'video/webm' ? 'webm' : '';
  if (!extension) throw new Error(`Videodaten und MIME-Typ passen nicht zu einem unterstützten MP4-/WebM-Container (${actualMime || 'unbekannt'}).`);

  const safeBaseName = fileName.replace(/\\.[a-z0-9]+$/i, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'zero-episode';
  const finalFileName = `${safeBaseName}.${extension}`;
  const shareNavigator = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data?: ShareData) => Promise<void> };

  // Safari and embedded browsers can expose Web Share but throw from canShare
  // for unsupported file types. Treat that as a capability miss and use the
  // download path instead of failing the user's export.
  if (typeof File !== 'undefined' && typeof shareNavigator.share === 'function') {
    try {
      const file = new File([blob], finalFileName, { type: actualMime });
      if (shareNavigator.canShare?.({ files: [file] })) {
        try {
          await shareNavigator.share({ files: [file], title: safeBaseName });
          return 'shared';
        } catch (error) {
          if (isShareCancelled(error)) throw error;
          // Fall through to the browser download if native sharing is unavailable.
        }
      }
    } catch (error) {
      if (isShareCancelled(error)) throw error;
      // File construction / canShare failures must not discard the rendered video.
    }
  }

  triggerBrowserDownload(blob, finalFileName);
  return 'downloaded';
}
