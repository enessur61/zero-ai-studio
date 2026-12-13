import { inspectRasterDataUrl } from '../../../lib/localImageExport.ts';
import type { StudioProject } from '../../types/zero.ts';

export const PROJECT_IMAGE_PIN_VERSION = 'zero-project-image/v1';
export const PROJECT_IMAGE_BYTE_LIMIT = 8 * 1024 * 1024;
const idPattern = /^[A-Za-z0-9._:-]{1,128}$/u;
const mimePattern = /^image\/(?:png|jpeg|webp)$/u;
const digestPattern = /^[a-f0-9]{64}$/u;

export function projectImageCommand(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 140) return undefined;
  const match = /^Archivbild: ([A-Za-z0-9._:-]{1,128})$/u.exec(input.trim());
  return match ? `Archivbild: ${match[1]}` : undefined;
}

/** Only explicitly selected embedded bytes in the owned project. Do not fetch
 * remote references, follow URLs, generate substitutes or retain another copy. */
export function projectImageSource(project: Pick<StudioProject, 'assets'>, input: unknown) {
  const command = projectImageCommand(input);
  if (!command || !Array.isArray(project.assets)) throw new Error('Archivbild fehlt.');
  const id = command.slice('Archivbild: '.length);
  const matches = project.assets.filter(asset => asset.id === id);
  const asset = matches.length === 1 ? matches[0] : undefined;
  if (!asset || asset.type !== 'image' || typeof asset.url !== 'string' || asset.url.length > Math.ceil(PROJECT_IMAGE_BYTE_LIMIT / 3) * 4 + 32) {
    throw new Error('Archivbild fehlt oder ist nicht eindeutig.');
  }
  const { mime, bytes } = inspectRasterDataUrl(asset.url);
  if (!mimePattern.test(mime) || bytes > PROJECT_IMAGE_BYTE_LIMIT) throw new Error('Nur eingebettete PNG-, JPEG- und WebP-Bilder.');
  const encoded = asset.url.slice(asset.url.indexOf(',') + 1);
  // Require canonical base64 padding bits, without decoding the entire asset
  // during metadata listing. Full bytes are hashed by the execution adapter.
  const tail = encoded.slice(-4);
  if (btoa(atob(tail)) !== tail) throw new Error('Nicht kanonische Bildkodierung.');
  return { assetId: id, mime, byteLength: bytes, encoded };
}

export type ProjectImagePin = Readonly<{ schema: typeof PROJECT_IMAGE_PIN_VERSION; assetId: string; mime: string; byteLength: number; sha256: string }>;
export function readProjectImagePin(text: string): ProjectImagePin {
  if (typeof text !== 'string' || text.length > 512) throw new Error('Ungültiger Bildnachweis.');
  const pin = JSON.parse(text) as ProjectImagePin;
  if (!pin || Object.keys(pin).sort().join(',') !== 'assetId,byteLength,mime,schema,sha256' ||
      pin.schema !== PROJECT_IMAGE_PIN_VERSION || typeof pin.assetId !== 'string' || !idPattern.test(pin.assetId) ||
      typeof pin.mime !== 'string' || !mimePattern.test(pin.mime) || !Number.isSafeInteger(pin.byteLength) ||
      pin.byteLength < 12 || pin.byteLength > PROJECT_IMAGE_BYTE_LIMIT || typeof pin.sha256 !== 'string' || !digestPattern.test(pin.sha256)) {
    throw new Error('Ungültiger Bildnachweis.');
  }
  return Object.freeze(pin);
}

function decodeProjectImage(source: ReturnType<typeof projectImageSource>): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(source.byteLength);
  let offset = 0;
  for (let i = 0; i < source.encoded.length; i += 16384) {
    const chunk = atob(source.encoded.slice(i, i + 16384));
    for (let j = 0; j < chunk.length; j++) bytes[offset++] = chunk.charCodeAt(j);
  }
  if (offset !== bytes.length) throw new Error('Bildgröße geändert.');
  return bytes;
}
async function hashImage(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Sicherer SHA-256-Kontext fehlt.');
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('');
}

/** The scheduler persists a receipt, not another full image. Raster header
 * and byte identity are verified here; actual pixel decode remains the
 * existing browser image shelf's mandatory quality gate. */
export async function executeProjectImagePin(project: Pick<StudioProject, 'assets'>, command: string): Promise<string> {
  const source = projectImageSource(project, command);
  const { assetId, mime, byteLength } = source;
  const sha256 = await hashImage(decodeProjectImage(source));
  return JSON.stringify({ schema: PROJECT_IMAGE_PIN_VERSION, assetId, mime, byteLength, sha256 });
}

/** Fresh server receipt plus exact current project bytes; publication then
 * requires the existing shelf's real raster decode. No remote or SVG fallback. */
export async function materializeProjectImagePin(project: StudioProject, pin: ProjectImagePin, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted();
  const checked = readProjectImagePin(JSON.stringify(pin));
  const source = projectImageSource(project, `Archivbild: ${checked.assetId}`);
  if (source.mime !== checked.mime || source.byteLength !== checked.byteLength) throw new Error('Archivbild geändert.');
  const bytes = decodeProjectImage(source);
  if (await hashImage(bytes) !== checked.sha256) throw new Error('Archivbild geändert.');
  signal?.throwIfAborted();
  return new Blob([bytes], { type: checked.mime });
}
