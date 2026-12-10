import { compileHfColorCurve, type HfColorCurvePoint } from './vendor/hyperframes/colorGradingCurves.ts';

/** Explicit, non-destructive local still-image exports. No provider dispatch. */
export const IMAGE_EXPORT_LOOKS = ['original', 'soft', 'contrast'] as const;
export type ImageExportLook = typeof IMAGE_EXPORT_LOOKS[number];
const lookCurves = {
  soft: [[0, 0], [.2, .26], [.5, .5], [.8, .74], [1, 1]],
  contrast: [[0, 0], [.2, .14], [.5, .5], [.8, .86], [1, 1]],
} as const satisfies Record<Exclude<ImageExportLook, 'original'>, readonly HfColorCurvePoint[]>;
const lookLuts = Object.fromEntries(Object.entries(lookCurves).map(([name, points]) => [name, Uint8ClampedArray.from(compileHfColorCurve(points, 256), value => value * 255)]));

/** Monotone display-RGB tone curves; no HDR, neural enhancement or alpha edits. */
export function applyImageExportLook(data: Uint8ClampedArray, look: ImageExportLook): void {
  if (!IMAGE_EXPORT_LOOKS.includes(look) || data.length % 4 !== 0 || data.length > 1920 * 1920 * 4) throw new Error('Ungültige Farbkurve oder Pixeldaten.');
  if (look === 'original') return;
  const lut = lookLuts[look];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    for (let channel = 0; channel < 3; channel++) data[i + channel] = lut[data[i + channel]];
  }
}

export const IMAGE_EXPORT_RATIOS = ['16:9', '9:16', '1:1', '4:3'] as const;
export type ImageExportRatio = typeof IMAGE_EXPORT_RATIOS[number];
export type ImageExportMime = 'image/png' | 'image/jpeg';
export type ImageAnchor = 0 | 0.5 | 1;
export interface ImageExportOptions {
  ratio: ImageExportRatio;
  maxEdge: 1280 | 1920;
  horizontal: ImageAnchor;
  vertical: ImageAnchor;
  mime: ImageExportMime;
  look?: ImageExportLook;
}
export interface ImageExportGeometry {
  sx: number; sy: number; sw: number; sh: number; width: number; height: number;
}
export interface LocalImageVariant extends ImageExportGeometry {
  ratio: ImageExportRatio;
  mime: ImageExportMime;
  dataUrl: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_BATCH_BYTES = 16 * 1024 * 1024;
export const MAX_IMAGE_DRAFTS = 24;
const MAX_GALLERY_ENCODED_CHARS = 48 * 1024 * 1024;
const MAX_DATA_URL_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64;
const MAX_DECODED_PIXELS = 24 * 1024 * 1024;
const RASTER_PREFIX = /^data:(image\/(?:png|jpeg|webp|gif));base64,/;
const STATIC_IMAGE = /^\/assets\/images\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i;
const anchors: readonly number[] = [0, 0.5, 1];

export function assertImageGeometry(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 8192 || height > 8192 || width * height > MAX_DECODED_PIXELS) {
    throw new Error('Das Bild hat eine ungültige oder zu große Pixelauflösung (max. 8192 px und 24 MP).');
  }
}

export function planImageExport(width: number, height: number, options: ImageExportOptions): ImageExportGeometry {
  assertImageGeometry(width, height);
  if (!IMAGE_EXPORT_RATIOS.includes(options.ratio) || ![1280, 1920].includes(options.maxEdge) ||
      !anchors.includes(options.horizontal) || !anchors.includes(options.vertical) ||
      !['image/png', 'image/jpeg'].includes(options.mime) || (options.look !== undefined && !IMAGE_EXPORT_LOOKS.includes(options.look))) throw new Error('Ungültige Bildexport-Einstellungen.');
  const [rw, rh] = options.ratio.split(':').map(Number);
  const units = Math.floor(Math.min(width / rw, height / rh));
  if (units < 1) throw new Error('Das Original ist zu klein für dieses Bildformat.');
  const sw = units * rw, sh = units * rh;
  const outputUnits = Math.min(units, Math.floor(options.maxEdge / Math.max(rw, rh)));
  return { sx: Math.round((width - sw) * options.horizontal), sy: Math.round((height - sh) * options.vertical),
    sw, sh, width: outputUnits * rw, height: outputUnits * rh };
}

/** Confirm a bounded raster data URL and its declared container signature. */
export function inspectRasterDataUrl(url: string): { mime: string; bytes: number } {
  const match = RASTER_PREFIX.exec(url);
  if (!match) throw new Error('Nur PNG-, JPEG-, WebP- und GIF-Rasterbilder werden unterstützt.');
  const encoded = url.slice(match[0].length);
  const bytes = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  if (!encoded || encoded.length % 4 !== 0 || bytes > MAX_IMAGE_BYTES || bytes < 12 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('Bilddatei ungültig oder größer als 8 MB.');
  }
  const head = atob(encoded.slice(0, 16));
  const mime = match[1];
  const valid = mime === 'image/png' ? head.startsWith('\x89PNG\r\n\x1a\n')
    : mime === 'image/jpeg' ? head.startsWith('\xff\xd8\xff')
    : mime === 'image/webp' ? head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP'
    : /^GIF8[79]a/.test(head);
  if (!valid) throw new Error('Bildinhalt stimmt nicht mit dem Dateiformat überein.');
  return { mime, bytes };
}

export function imageDownloadExtension(url: string): string {
  const mime = RASTER_PREFIX.exec(url)?.[1];
  if (mime) return mime === 'image/jpeg' ? 'jpg' : mime.slice(6);
  if (STATIC_IMAGE.test(url)) return url.toLowerCase().split('.').at(-1) === 'jpeg' ? 'jpg' : url.toLowerCase().split('.').at(-1)!;
  return 'png';
}

export function decodeRaster(url: string): Promise<HTMLImageElement> {
  // Only embedded raster media or existing same-origin studio templates. No
  // remote URL fetch, SVG, script, object URL or provider fallback.
  if (!STATIC_IMAGE.test(url)) inspectRasterDataUrl(url);
  return new Promise((resolve, reject) => {
    const image = new Image();
    const cleanup = () => { clearTimeout(timeout); image.onload = null; image.onerror = null; };
    const fail = () => { cleanup(); image.removeAttribute('src'); reject(new Error('Das Rasterbild konnte nicht dekodiert werden.')); };
    const timeout = setTimeout(fail, 15000);
    image.onload = () => {
      cleanup();
      try { assertImageGeometry(image.naturalWidth, image.naturalHeight); resolve(image); }
      catch (error) { image.removeAttribute('src'); reject(error); }
    };
    image.onerror = fail;
    image.src = url;
  });
}

export async function verifyRasterImage(url: string): Promise<{ width: number; height: number }> {
  const image = await decodeRaster(url);
  try { return { width: image.naturalWidth, height: image.naturalHeight }; }
  finally { image.removeAttribute('src'); }
}

/** A bounded batch shares one decoded original. Nothing is published until
 * every requested variant passes MIME, byte-size and actual decode checks. */
export async function renderLocalImageVariants(url: string, options: readonly ImageExportOptions[]): Promise<LocalImageVariant[]> {
  if (options.length < 1 || options.length > 3 || new Set(options.map(item => item.ratio)).size !== options.length) {
    throw new Error('Bitte ein bis drei unterschiedliche Bildformate auswählen.');
  }
  const image = await decodeRaster(url);
  const results: LocalImageVariant[] = [];
  let totalBytes = 0;
  try {
    const plans = options.map(option => planImageExport(image.naturalWidth, image.naturalHeight, option));
    for (const [index, option] of options.entries()) {
      const geometry = plans[index];
      const canvas = document.createElement('canvas');
      canvas.width = geometry.width; canvas.height = geometry.height;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D nicht verfügbar.');
        // JPEG has no alpha channel. Use a predictable white matte, while PNG
        // retains transparency. The source remains untouched.
        if (option.mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, geometry.sx, geometry.sy, geometry.sw, geometry.sh, 0, 0, geometry.width, geometry.height);
        if (option.look && option.look !== 'original') {
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          applyImageExportLook(pixels.data, option.look);
          ctx.putImageData(pixels, 0, 0);
        }
        const dataUrl = canvas.toDataURL(option.mime, 0.94);
        const info = inspectRasterDataUrl(dataUrl);
        totalBytes += info.bytes;
        if (info.mime !== option.mime || totalBytes > MAX_BATCH_BYTES) throw new Error('Bildexportformat oder Speichergrenze nicht bestätigt.');
        const decoded = await verifyRasterImage(dataUrl);
        if (decoded.width !== geometry.width || decoded.height !== geometry.height) throw new Error('Exportauflösung stimmt nicht mit dem Zuschnitt überein.');
        results.push({ ...geometry, ratio: option.ratio, mime: option.mime, dataUrl });
      } finally { canvas.width = 0; canvas.height = 0; }
    }
    return results;
  } finally { image.removeAttribute('src'); }
}

/** Limit retained session media, not server archives. Never evict originals. */
export function hasImageDraftCapacity(gallery: readonly { url: string }[], count = 1, reserveMaxImage = false): boolean {
  return Number.isSafeInteger(count) && count > 0 && gallery.length + count <= MAX_IMAGE_DRAFTS &&
    gallery.reduce((sum, item) => sum + item.url.length, 0) + (reserveMaxImage ? count * MAX_DATA_URL_CHARS : 0) <= MAX_GALLERY_ENCODED_CHARS;
}

export function appendImageDrafts<T extends { id: string; url: string }>(gallery: readonly T[], incoming: readonly T[]): T[] {
  const combined = [...incoming, ...gallery];
  if (!hasImageDraftCapacity(gallery, incoming.length) ||
      combined.reduce((sum, item) => sum + item.url.length, 0) > MAX_GALLERY_ENCODED_CHARS) {
    throw new Error('Die Entwurfsgalerie ist voll. Sichere gewünschte Bilder und entferne einzelne Entwürfe. Originale werden nicht automatisch gelöscht.');
  }
  if (new Set(combined.map(item => item.id)).size !== combined.length) throw new Error('Doppelte Bildkennung.');
  return combined;
}
