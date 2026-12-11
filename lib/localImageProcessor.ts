import { inspectImagePixels, prepareTechnicalImageGrade, type ImagePixelQuality } from './technicalImageGrade.ts';
import { assertImageGeometry, decodeRaster, inspectRasterDataUrl } from './localImageExport.ts';

export type ImageFilterPreset = 'original' | 'noir' | 'warm_tungsten' | 'cold_berlin' | 'upscale_2x' | 'technical_grade';
export const LOCAL_IMAGE_EDIT_PROFILE = 'rgba-still-v2';
const presets: readonly ImageFilterPreset[] = ['original', 'noir', 'warm_tungsten', 'cold_berlin', 'upscale_2x', 'technical_grade'];
const maxDim = 2048;

/** Still-only edit: never flatten an animated GIF/APNG/WebP implicitly. Static
 * studio JPEG templates are the only path-based sources used by this editor. */
export function assertStillImageSource(url: string): void {
  if (/^\/assets\/images\/[a-z0-9_-]+\.jpe?g$/i.test(url)) return;
  const { mime } = inspectRasterDataUrl(url);
  if (mime === 'image/gif') throw new Error('Animierte oder GIF-Bilder werden nicht als Standbild bearbeitet.');
  if (mime === 'image/jpeg') return;
  const raw = atob(url.slice(url.indexOf(',') + 1));
  const png = mime === 'image/png';
  const uint32 = (i: number) => png
    ? raw.charCodeAt(i) * 16777216 + raw.charCodeAt(i+1) * 65536 + raw.charCodeAt(i+2) * 256 + raw.charCodeAt(i+3)
    : raw.charCodeAt(i) + raw.charCodeAt(i+1) * 256 + raw.charCodeAt(i+2) * 65536 + raw.charCodeAt(i+3) * 16777216;
  if (!png && uint32(4) + 8 !== raw.length) throw new Error('WebP-Container unvollständig.');
  let offset = png ? 8 : 12;
  let ended = !png;
  while (offset < raw.length) {
    if (offset + (png ? 12 : 8) > raw.length) throw new Error('Rastercontainer unvollständig.');
    const type = raw.slice(offset + (png ? 4 : 0), offset + (png ? 8 : 4));
    const size = uint32(offset + (png ? 0 : 4));
    const next = offset + (png ? 12 : 8) + size + (!png ? size % 2 : 0);
    if (next > raw.length) throw new Error('Rastercontainer unvollständig.');
    if (['acTL', 'fcTL', 'fdAT', 'ANIM', 'ANMF'].includes(type) ||
        (!png && type === 'VP8X' && (raw.charCodeAt(offset+8) & 2) !== 0)) {
      throw new Error('Animierte Bilder werden nicht als Standbild bearbeitet.');
    }
    offset = next;
    if (png && type === 'IEND') { ended = size === 0 && offset === raw.length; break; }
  }
  if (!ended) throw new Error('PNG-Container unvollständig.');
}

export function planLocalImageEdit(width: number, height: number, preset: ImageFilterPreset): { width: number; height: number } {
  assertImageGeometry(width, height);
  if (!presets.includes(preset)) throw new Error('Unbekannte lokale Bildbearbeitung.');
  if (Math.max(width, height) > maxDim) throw new Error('Original über 2048 px: zuerst bewusst eine Formatvariante exportieren. Keine automatische Verkleinerung.');
  const scale = preset === 'upscale_2x' ? Math.min(2, maxDim / Math.max(width, height)) : 1;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Real pixel edits, including browsers without CanvasRenderingContext2D.filter.
 * Tint modifies color only, never fills transparent pixels or increases alpha. */
export function applyImageFilterPixels(data: Uint8ClampedArray, preset: 'noir' | 'warm_tungsten' | 'cold_berlin'): boolean {
  if (data.length % 4 !== 0 || data.length > maxDim * maxDim * 4 || !['noir','warm_tungsten','cold_berlin'].includes(preset)) throw new Error('Ungültige Filterdaten.');
  let changed = false;
  const contrast = (value: number, factor: number) => (value - 127.5) * factor + 127.5;
  const clip = (value: number) => Math.round(Math.max(0, Math.min(255, value)));
  for (let i = 0; i < data.length; i += 4) {
    if (data[i+3] === 0) continue;
    const r = data[i], g = data[i+1], b = data[i+2];
    const y = .2126*r + .7152*g + .0722*b;
    for (let c = 0; c < 3; c++) {
      const original = data[i+c];
      const v = clip(preset === 'noir' ? contrast(y,1.32)*.94 : preset === 'warm_tungsten'
        ? contrast(c === 2 ? original*.88+y*.12-10 : original*.92+y*.08+(c === 0 ? 13 : 5),1.12)*.98
        : contrast(y+(original-y)*.85,1.16)*.95*.84+(c === 0 ? 20 : c === 1 ? 58 : 112)*.16);
      if (v !== original) { data[i+c] = v; changed = true; }
    }
  }
  return changed;
}

export interface LocalImageResult {
  dataUrl: string; width: number; height: number; operation: string;
  changed: boolean; before?: ImagePixelQuality; after: ImagePixelQuality;
}
function canvasFor(width: number, height: number) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  return canvas;
}
function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D nicht verfügbar.');
  return ctx;
}
function release(canvas: HTMLCanvasElement): void { canvas.width = 0; canvas.height = 0; }

export async function inspectImageLocally(url: string): Promise<ImagePixelQuality> {
  assertStillImageSource(url);
  const image = await decodeRaster(url);
  try {
    const { width, height } = planLocalImageEdit(image.naturalWidth, image.naturalHeight, 'original');
    const canvas = canvasFor(width, height);
    try {
      const ctx = context(canvas); ctx.drawImage(image, 0, 0, width, height);
      return inspectImagePixels(ctx.getImageData(0,0,width,height).data, width, height);
    } finally { release(canvas); }
  } finally { image.removeAttribute('src'); }
}

/** Verify the actual encoded PNG again, including opacity and opaque RGB.
 * Partially transparent RGB is subject to Canvas premultiplication rounding. */
async function verifyImageCopy(dataUrl: string, width: number, height: number, expected: Uint8ClampedArray): Promise<ImagePixelQuality> {
  if (inspectRasterDataUrl(dataUrl).mime !== 'image/png') throw new Error('Lokaler PNG-Export nicht bestätigt.');
  const image = await decodeRaster(dataUrl);
  try {
    if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('Lokale Bildauflösung nicht bestätigt.');
    const canvas = canvasFor(width, height);
    try {
      const ctx = context(canvas); ctx.drawImage(image,0,0,width,height);
      const actual = ctx.getImageData(0,0,width,height).data;
      for (let i = 0; i < expected.length; i += 4) {
        if (actual[i+3] !== expected[i+3] || (expected[i+3] === 255 &&
            (actual[i] !== expected[i] || actual[i+1] !== expected[i+1] || actual[i+2] !== expected[i+2]))) {
          throw new Error('PNG-Kopie verändert bestätigte Pixel oder Transparenz. Original bleibt erhalten.');
        }
      }
      return inspectImagePixels(actual,width,height);
    } finally { release(canvas); }
  } finally { image.removeAttribute('src'); }
}

export async function processImageLocally(imageUrl: string, preset: ImageFilterPreset): Promise<LocalImageResult> {
  if (!presets.includes(preset)) throw new Error('Unbekannte lokale Bildbearbeitung.');
  assertStillImageSource(imageUrl);
  const image = await decodeRaster(imageUrl);
  let copy: { dataUrl: string; width: number; height: number; operation: string; pixels: Uint8ClampedArray; before?: ImagePixelQuality };
  try {
    const { width,height } = planLocalImageEdit(image.naturalWidth,image.naturalHeight,preset);
    const canvas = canvasFor(width,height);
    try {
      const ctx = context(canvas); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image,0,0,width,height);
      const pixels = ctx.getImageData(0,0,width,height);
      const grade = preset === 'technical_grade' ? prepareTechnicalImageGrade(pixels.data,width,height) : undefined;
      const before = grade?.before ?? inspectImagePixels(pixels.data,width,height);
      let changed = false, operation: string;
      if (grade) {
        changed = grade.changed;
        if (changed) pixels.data.set(grade.pixels);
        operation = changed ? 'Lokale technische Farbkorrektur (Tonwertheuristik)' : 'Keine sichere Tonwertkorrektur gewählt';
      } else if (preset === 'upscale_2x') {
        changed = width !== image.naturalWidth || height !== image.naturalHeight;
        operation = changed ? `Lokale Interpolation (${width}x${height}, keine KI-Details)` : 'Auflösungsgrenze erreicht';
      } else if (preset === 'noir' || preset === 'warm_tungsten' || preset === 'cold_berlin') {
        changed = applyImageFilterPixels(pixels.data,preset); operation = `Lokales Grading (${preset})`;
      } else operation = 'Original geprüft';
      if (!changed) return { dataUrl: imageUrl,width,height,operation,changed:false,before,after:before };
      if (preset !== 'upscale_2x') ctx.putImageData(pixels,0,0);
      // Canvas can round partially transparent RGB; validate the real rendered pixels.
      const rendered = ctx.getImageData(0,0,width,height).data;
      for (let i = 0; i < rendered.length; i += 4) {
        if (rendered[i+3] !== pixels.data[i+3] || (pixels.data[i+3] === 255 &&
          (rendered[i] !== pixels.data[i] || rendered[i+1] !== pixels.data[i+1] || rendered[i+2] !== pixels.data[i+2]))) throw new Error('Canvas-Pixelbearbeitung nicht bestätigt.');
      }
      copy = { dataUrl:canvas.toDataURL('image/png'),width,height,operation,pixels:rendered,before:preset === 'upscale_2x' ? undefined : before };
    } finally { release(canvas); }
  } finally { image.removeAttribute('src'); }
  const after = await verifyImageCopy(copy.dataUrl,copy.width,copy.height,copy.pixels);
  return { dataUrl:copy.dataUrl,width:copy.width,height:copy.height,operation:copy.operation,changed:true,before:copy.before,after };
}

/** Reuse only a live, immutable gallery source and its confirmed exact profile.
 * URL-based templates are not cache identities; their content can change. */
export interface ConfirmedImageEdit {
  sourceId: string; sourceSha256: string; resultSha256: string; profile: typeof LOCAL_IMAGE_EDIT_PROFILE; preset: ImageFilterPreset;
  width: number; height: number;
}
export function findConfirmedImageEdit<T extends { id: string; url: string; edit?: ConfirmedImageEdit }>(gallery: readonly T[], source: T, preset: ImageFilterPreset, sourceSha256: string): T | undefined {
  if (!/^[a-f0-9]{64}$/.test(sourceSha256) || !source.url.startsWith('data:') || !gallery.some(item => item === source)) return undefined;
  return gallery.find(item => item.id !== source.id && item.url.startsWith('data:image/png;base64,') &&
    item.edit?.sourceId === source.id && item.edit.sourceSha256 === sourceSha256 && /^[a-f0-9]{64}$/.test(item.edit.resultSha256) &&
    item.edit.profile === LOCAL_IMAGE_EDIT_PROFILE && item.edit.preset === preset);
}
