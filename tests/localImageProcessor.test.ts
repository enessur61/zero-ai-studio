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
  assert.equal(lastContext?.imageSmoothingEnabled, true);
  assert.equal(lastContext?.imageSmoothingQuality, 'high');
  assert.equal(drawCalls.length, 1);

  imageSize = { width: 3000, height: 2000 };
  const bounded = await processImageLocally('data:image/png;base64,AA==', 'upscale_2x');
  assert.equal(bounded.width, 2048, '2x upscaling must enforce the 2048px maximum dimension');
  assert.equal(bounded.height, 1365);

  imageSize = { width: 120, height: 80 };
  const noir = await processImageLocally('data:image/png;base64,AA==', 'noir');
  assert.equal(noir.width, 120);
  assert.equal(lastContext?.filter, 'grayscale(100%) contrast(132%) brightness(94%)');

  const warm = await processImageLocally('data:image/png;base64,AA==', 'warm_tungsten');
  assert.equal(lastContext?.filter, 'sepia(28%) contrast(112%) saturate(118%) brightness(98%)');
  assert.match(warm.operation, /Lokales Grading/);

  const cold = await processImageLocally('data:image/png;base64,AA==', 'cold_berlin');
  assert.equal(lastContext?.filter, 'none');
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
