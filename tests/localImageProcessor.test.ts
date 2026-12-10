import assert from 'node:assert/strict';
import { processImageLocally } from '../lib/localImageProcessor.ts';

const originalImageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Image');
const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
let imageSize = { width: 100, height: 50 };
let failImageLoad = false;
let noCanvasContext = false;
let lastContext: {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: string;
  filter: string;
  fillStyle: string;
  drawImage: (...args: unknown[]) => void;
  fillRect: (...args: unknown[]) => void;
} | null = null;
const observedContext = () => lastContext;
const drawCalls: unknown[][] = [];
const fillCalls: unknown[][] = [];

class FakeImage {
  width = imageSize.width;
  height = imageSize.height;
  crossOrigin = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => failImageLoad ? this.onerror?.() : this.onload?.());
  }
}

const canvas = {
  width: 0,
  height: 0,
  getContext: () => {
    if (noCanvasContext) return null;
    lastContext = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      filter: 'none',
      fillStyle: '',
      drawImage: (...args: unknown[]) => drawCalls.push(args),
      fillRect: (...args: unknown[]) => fillCalls.push(args),
    };
    return lastContext;
  },
  toDataURL: () => 'data:image/png;base64,c3ludGhldGlj',
};

Object.defineProperty(globalThis, 'Image', {
  configurable: true,
  writable: true,
  value: FakeImage,
});
Object.defineProperty(globalThis, 'document', {
  configurable: true,
  writable: true,
  value: { createElement: (tag: string) => {
    assert.equal(tag, 'canvas');
    return canvas;
  } },
});

try {
  const upscaled = await processImageLocally('data:image/png;base64,AA==', 'upscale_2x');
  assert.equal(upscaled.width, 200);
  assert.equal(upscaled.height, 100);
  assert.equal(upscaled.dataUrl, 'data:image/png;base64,c3ludGhldGlj');
  assert.match(upscaled.operation, /2x Upscaling/);
  assert.equal(observedContext()?.imageSmoothingEnabled, true);
  assert.equal(observedContext()?.imageSmoothingQuality, 'high');
  assert.equal(drawCalls.length, 1);

  imageSize = { width: 3000, height: 2000 };
  const bounded = await processImageLocally('data:image/png;base64,AA==', 'upscale_2x');
  assert.equal(bounded.width, 2048, '2x upscaling must enforce the 2048px maximum dimension');
  assert.equal(bounded.height, 1365);

  imageSize = { width: 120, height: 80 };
  const noir = await processImageLocally('data:image/png;base64,AA==', 'noir');
  assert.equal(noir.width, 120);
  assert.equal(observedContext()?.filter, 'grayscale(100%) contrast(132%) brightness(94%)');

  const warm = await processImageLocally('data:image/png;base64,AA==', 'warm_tungsten');
  assert.equal(observedContext()?.filter, 'sepia(28%) contrast(112%) saturate(118%) brightness(98%)');
  assert.match(warm.operation, /Lokales Grading/);

  const cold = await processImageLocally('data:image/png;base64,AA==', 'cold_berlin');
  assert.equal(observedContext()?.filter, 'none');
  assert.equal(fillCalls.length, 1, 'cold Berlin preset applies a local blue tint overlay');

  noCanvasContext = true;
  await assert.rejects(
    () => processImageLocally('data:image/png;base64,AA==', 'noir'),
    /Canvas 2D nicht verfügbar/,
  );
  noCanvasContext = false;

  failImageLoad = true;
  await assert.rejects(
    () => processImageLocally('https://invalid.local/image.png', 'noir'),
    /Bild konnte nicht im lokalen Canvas verarbeitet werden/,
  );
} finally {
  if (originalImageDescriptor) Object.defineProperty(globalThis, 'Image', originalImageDescriptor);
  else delete (globalThis as { Image?: unknown }).Image;
  if (originalDocumentDescriptor) Object.defineProperty(globalThis, 'document', originalDocumentDescriptor);
  else delete (globalThis as { document?: unknown }).document;
}

console.log('ZERO local image processing tests passed: filters, bounded 2x upscale, canvas failure and image-load failure.');

// Registered with the existing image suite, no new test runner dependency.
import { test } from 'node:test';
import { appendImageDrafts, hasImageDraftCapacity, MAX_IMAGE_DRAFTS, assertImageGeometry, imageDownloadExtension, inspectRasterDataUrl, planImageExport, renderLocalImageVariants, verifyRasterImage, type ImageExportOptions } from '../lib/localImageExport.ts';
import { decideImageRequest } from '../src/zero/intelligence/imageToolRouter.ts';
const exportOptions = { ratio: '9:16', maxEdge: 1920, horizontal: 0.5, vertical: 0.5, mime: 'image/png' } as const;

test('export geometry preserves exact aspect ratios, anchors and source bounds', () => {
  assert.deepEqual(planImageExport(4000, 3000, exportOptions), { sx: 1159, sy: 4, sw: 1683, sh: 2992, width: 1080, height: 1920 });
  for (const ratio of ['16:9', '9:16', '1:1', '4:3'] as const) {
    for (const horizontal of [0, 0.5, 1] as const) for (const vertical of [0, 0.5, 1] as const) {
      const [rw, rh] = ratio.split(':').map(Number);
      for (const [width, height] of [[4000, 3000], [3000, 4000], [321, 197], [197, 321], [16, 16]]) {
        const p = planImageExport(width, height, { ...exportOptions, ratio, horizontal, vertical });
        assert.equal(p.width * rh, p.height * rw);
        assert.equal(p.sw * rh, p.sh * rw);
        assert.ok(p.sx >= 0 && p.sy >= 0 && p.sx + p.sw <= width && p.sy + p.sh <= height);
        assert.ok(p.width <= p.sw && p.height <= p.sh && Math.max(p.width, p.height) <= 1920);
        assert.equal(p.sx, Math.round((width - p.sw) * horizontal));
        assert.equal(p.sy, Math.round((height - p.sh) * vertical));
      }
    }
  }
});

test('export rejects invalid dimensions, ratios, output types and anchors', () => {
  for (const [w, h] of [[0, 20], [NaN, 20], [Infinity, 20], [8193, 10], [8192, 8192], [1.5, 10]]) assert.throws(() => assertImageGeometry(w, h));
  for (const override of [{ ratio: '0:0' }, { ratio: '__proto__' }, { horizontal: NaN }, { vertical: 2 }, { maxEdge: 2048 }, { mime: 'image/svg+xml' }]) {
    assert.throws(() => planImageExport(1000, 1000, { ...exportOptions, ...override } as ImageExportOptions));
  }
  assert.throws(() => planImageExport(8, 8, exportOptions), /zu klein/);
});

const data = (mime: string, binary: string) => `data:${mime};base64,${btoa(binary)}`;
const png = data('image/png', '\x89PNG\r\n\x1a\n00000000');
const jpg = data('image/jpeg', '\xff\xd8\xff0000000000000');
const webp = data('image/webp', 'RIFF0000WEBP0000');
const gif = data('image/gif', 'GIF89a0000000000');
test('inspect raster signatures, enforce byte budget and derive download extension', () => {
  for (const [url, type, ext] of [[png, 'image/png', 'png'], [jpg, 'image/jpeg', 'jpg'], [webp, 'image/webp', 'webp'], [gif, 'image/gif', 'gif']]) {
    assert.equal(inspectRasterDataUrl(url).mime, type);
    assert.equal(imageDownloadExtension(url), ext);
  }
  assert.equal(imageDownloadExtension('/assets/images/example.jpeg'), 'jpg');
  for (const url of [png.replace('image/png', 'image/jpeg'), 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,AAAA', png + '!', png.replace('base64,', 'base64, '), 'https://example.invalid/a.png', 'data:image/png;base64,' + 'A'.repeat(12 * 1024 * 1024)]) assert.throws(() => inspectRasterDataUrl(url));
});

test('explicit local image routing cannot launch an unknown remote operation', () => {
  assert.deepEqual(decideImageRequest('Bild auf 9:16 zuschneiden!', false), { kind: 'crop', ratio: '9:16' });
  assert.deepEqual(decideImageRequest('Crop image to 4:3', true), { kind: 'crop', ratio: '4:3' });
  assert.deepEqual(decideImageRequest('Bild in drei Formaten exportieren', false), { kind: 'variants' });
  assert.deepEqual(decideImageRequest('Correct image colors', true), { kind: 'filter', preset: 'technical_grade' });
  for (const command of ['Make a portrait without any cloud services', 'Bild nur lokal erzeugen', 'Offline ein Bild erzeugen', 'Lokales Bild erstellen', 'Create an image offline-only']) {
    assert.deepEqual(decideImageRequest(command, false), { kind: 'blocked' });
  }
  assert.deepEqual(decideImageRequest('Unbekannter Auftrag', true), { kind: 'blocked' });
  assert.deepEqual(decideImageRequest('Generate a noir portrait', false), { kind: 'generate' });
  assert.deepEqual(decideImageRequest('Crop image to 9:16 and generate a new image', true), { kind: 'blocked' });
});

test('invalid remote, forged raster and repeated batch requests stop before decoding', async () => {
  await assert.rejects(verifyRasterImage('https://example.invalid/image.png'), /Rasterbilder/);
  await assert.rejects(verifyRasterImage(png.replace('image/png', 'image/jpeg')), /Dateiformat/);
  await assert.rejects(renderLocalImageVariants(png, [exportOptions, exportOptions]), /unterschiedliche/);
  await assert.rejects(renderLocalImageVariants(png, []), /ein bis drei/);
});


test('bounded gallery refuses additions instead of silently evicting source media', () => {
  const source = [{ id: 'original', url: png }];
  const variants = [{ id: 'crop', url: jpg }];
  const result = appendImageDrafts(source, variants);
  assert.deepEqual(result, [...variants, ...source]);
  assert.equal(source.length, 1);
  assert.equal(source[0].url, png);
  assert.throws(() => appendImageDrafts(source, source), /Doppelte/);
  const full = Array.from({ length: MAX_IMAGE_DRAFTS }, (_, i) => ({ id: `draft-${i}`, url: png }));
  assert.equal(hasImageDraftCapacity(full), false);
  assert.throws(() => appendImageDrafts(full, variants), /voll/);
  const large = [{ id: 'large', url: 'a'.repeat(47 * 1024 * 1024) }];
  assert.equal(hasImageDraftCapacity(large, 1, true), false);
  assert.throws(() => appendImageDrafts(large, [{ id: 'new', url: 'a'.repeat(2 * 1024 * 1024) }]), /voll/);
  assert.equal(full.length, MAX_IMAGE_DRAFTS);
});
