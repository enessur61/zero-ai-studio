import assert from 'node:assert/strict';
import { applyImageFilterPixels, assertStillImageSource, planLocalImageEdit, processImageLocally, findConfirmedImageEdit, LOCAL_IMAGE_EDIT_PROFILE, type ConfirmedImageEdit } from '../lib/localImageProcessor.ts';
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


test('local edit geometry never downsizes an original and labels bounded interpolation', () => {
  assert.deepEqual(planLocalImageEdit(100,50,'upscale_2x'), {width:200,height:100});
  assert.deepEqual(planLocalImageEdit(1600,800,'upscale_2x'), {width:2048,height:1024});
  assert.deepEqual(planLocalImageEdit(2048,1024,'upscale_2x'), {width:2048,height:1024});
  for (const preset of ['technical_grade','noir','upscale_2x'] as const) assert.throws(() => planLocalImageEdit(3000,2000,preset), /Keine automatische Verkleinerung/);
});

test('real RGB filters change visible pixels, preserve transparent and partial alpha, and noir is neutral', () => {
  const original = new Uint8ClampedArray([100,80,40,255,140,110,80,128,42,45,46,0]);
  for (const preset of ['noir','warm_tungsten','cold_berlin'] as const) {
    const pixels = original.slice(); assert.equal(applyImageFilterPixels(pixels,preset),true);
    assert.deepEqual([pixels[3],pixels[7],pixels[11]],[255,128,0]);
    assert.deepEqual(pixels.slice(8),original.slice(8));
    assert.notDeepEqual(pixels.slice(0,3),original.slice(0,3));
    if(preset === 'noir') assert.equal(pixels[0],pixels[1]), assert.equal(pixels[1],pixels[2]);
  }
  assert.throws(() => applyImageFilterPixels(new Uint8ClampedArray(3),'noir'));
});

test('still edit refuses external, SVG, animated or truncated source before decode', async () => {
  for(const url of ['https://example.invalid/x.png','data:image/svg+xml;base64,AAAA',gif,png,webp]) {
    assert.throws(() => assertStillImageSource(url));
    await assert.rejects(processImageLocally(url,'cold_berlin'));
  }
  const apng = data('image/png','\x89PNG\r\n\x1a\n\x00\x00\x00\x00acTL0000');
  assert.throws(() => assertStillImageSource(apng), /Animierte/);
  assert.doesNotThrow(() => assertStillImageSource('/assets/images/example.jpeg'));
});

test('confirmed edit reuse is tied to exact live source and profile; static URLs not cached', () => {
  type Entry = {id:string;url:string;edit?:ConfirmedImageEdit};
  const source:Entry={id:'source',url:jpg};
  const digest='a'.repeat(64), outputDigest='b'.repeat(64);
  const edited:Entry={id:'copy',url:png,edit:{sourceId:source.id,sourceSha256:digest,resultSha256:outputDigest,profile:LOCAL_IMAGE_EDIT_PROFILE,preset:'noir',width:16,height:16}};
  assert.equal(findConfirmedImageEdit([source,edited],source,'noir',digest),edited);
  assert.equal(findConfirmedImageEdit([source,edited],source,'cold_berlin',digest),undefined);
  assert.equal(findConfirmedImageEdit([source,edited],{...source,url:webp},'noir',digest),undefined);
  assert.equal(findConfirmedImageEdit([edited],source,'noir',digest),undefined);
  assert.equal(findConfirmedImageEdit([source,edited],source,'noir','c'.repeat(64)),undefined);
  assert.equal(findConfirmedImageEdit([source,edited],source,'noir',''),undefined);
  const staticSource={...source,url:'/assets/images/example.jpg'};
  assert.equal(findConfirmedImageEdit([staticSource,edited],staticSource,'noir',digest),undefined);
});

test('technical inspection command is local and never generation', () => {
  for (const prompt of ['Bild technisch prüfen','Bildqualität prüfen!','inspect image quality']) assert.deepEqual(decideImageRequest(prompt,false),{kind:'quality'});
});

test('decode and Canvas failures propagate without publishing an output', async () => {
  const oldImage = Object.getOwnPropertyDescriptor(globalThis,'Image');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis,'document');
  let fail = true;
  class DecodeBoundary {
    naturalWidth=16; naturalHeight=16;
    onload: (()=>void)|null=null; onerror: (()=>void)|null=null;
    set src(_url:string) { queueMicrotask(() => fail ? this.onerror?.() : this.onload?.()); }
    removeAttribute() {}
  }
  const canvas={width:0,height:0,getContext:()=>null};
  Object.defineProperty(globalThis,'Image',{value:DecodeBoundary,configurable:true});
  Object.defineProperty(globalThis,'document',{value:{createElement:()=>canvas},configurable:true});
  try {
    await assert.rejects(processImageLocally('/assets/images/example.jpeg','noir'),/dekodiert/);
    fail=false;
    await assert.rejects(processImageLocally('/assets/images/example.jpeg','noir'),/Canvas 2D nicht verfügbar/);
    assert.equal(canvas.width,0); assert.equal(canvas.height,0);
  } finally {
    if(oldImage) Object.defineProperty(globalThis,'Image',oldImage); else Reflect.deleteProperty(globalThis,'Image');
    if(oldDocument) Object.defineProperty(globalThis,'document',oldDocument); else Reflect.deleteProperty(globalThis,'document');
  }
});
