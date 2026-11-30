export interface ShareVideoOptions { blob: Blob; mimeType: string; fileName: string; }
export type VideoExportAction = 'shared' | 'downloaded';
export async function shareOrDownloadVideo({ blob, mimeType, fileName }: ShareVideoOptions): Promise<VideoExportAction> {
  const actualMime = (blob.type || mimeType || '').split(';')[0].trim().toLowerCase();
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const isMp4Container = header.length >= 8 && String.fromCharCode(...header.slice(4, 8)) === 'ftyp';
  const isWebmContainer = header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  const extension = isMp4Container && actualMime === 'video/mp4' ? 'mp4' : isWebmContainer && actualMime === 'video/webm' ? 'webm' : '';
  if (!extension) throw new Error(`Videodaten und MIME-Typ passen nicht zu einem unterstützten MP4-/WebM-Container (${actualMime || 'unbekannt'}).`);
  const safeBaseName = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'zero-episode';
  const file = typeof File !== 'undefined' ? new File([blob], `${safeBaseName}.${extension}`, { type: actualMime }) : null;
  const shareNavigator = navigator as Navigator & { canShare?: (data?: ShareData) => boolean; share?: (data?: ShareData) => Promise<void> };
  if (file && typeof shareNavigator.share === 'function' && shareNavigator.canShare?.({ files: [file] })) {
    try { await shareNavigator.share({ files: [file], title: safeBaseName }); return 'shared'; }
    catch (error) { if (error instanceof DOMException && error.name === 'AbortError') throw error; }
  }
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl; anchor.download = `${safeBaseName}.${extension}`;
  anchor.rel = 'noopener'; anchor.style.display = 'none';
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  return 'downloaded';
}
