import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';
import { awaitVideoRead } from './videoValidation.ts';

// ZERO's generated LTX clips are already capped at 20 MiB. Keep larger
// imported footage server-backed; never buffer a complete multi-scene film.
export const MAX_LOCAL_ARCHIVE_DECODE_BYTES = 20 * 1024 * 1024;
const IMMUTABLE_ARCHIVE = /^\/api\/projects\/[A-Za-z0-9_-]{1,128}\/videos\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function isImmutableProjectVideoArchive(url: string): boolean { return IMMUTABLE_ARCHIVE.test(url); }
export interface ProjectVideoDecodeSource { url: string; release: () => void }
export interface ClipByteIdentity { readonly sha256: string; readonly sizeBytes: number; readonly contentType: 'video/mp4' | 'video/webm' }
export class ProjectVideoIntegrityError extends Error {
  constructor(message = 'Archivclip: geprüfte Dateiidentität fehlt oder wurde verändert. Keine Neuerzeugung.', options?: ErrorOptions) {
    super(message, options); this.name = 'ProjectVideoIntegrityError';
  }
}
/** A fully downloaded body disagrees with the previously confirmed digest.
 * This is not a missing clip and never authorizes fresh generation. */
export class ProjectVideoCorruptPayloadError extends ProjectVideoIntegrityError {
  constructor() { super('Archivclip: Prüfsumme stimmt nicht überein. Keine Neuerzeugung.'); this.name = 'ProjectVideoCorruptPayloadError'; }
}
/** Copy only authoritative byte metadata. Strict LTX rendering must not fall
 * back to an unverified native range stream (including oversized archives). */
export function requireClipByteIdentity(value: unknown): ClipByteIdentity {
  const v = value as Partial<ClipByteIdentity> | null | undefined;
  if (!v || typeof v.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(v.sha256) ||
      typeof v.sizeBytes !== 'number' || !Number.isSafeInteger(v.sizeBytes) || v.sizeBytes < 1024 || v.sizeBytes > MAX_LOCAL_ARCHIVE_DECODE_BYTES ||
      (v.contentType !== 'video/mp4' && v.contentType !== 'video/webm')) throw new ProjectVideoIntegrityError();
  return Object.freeze({ sha256: v.sha256, sizeBytes: v.sizeBytes, contentType: v.contentType });
}
export function sameClipByteIdentity(a: ClipByteIdentity, b: ClipByteIdentity): boolean {
  return a.sha256 === b.sha256 && a.sizeBytes === b.sizeBytes && a.contentType === b.contentType;
}
export class ProjectVideoReadError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'ProjectVideoReadError'; }
}

/** Read only an authenticated, immutable ZERO archive. For small clips use
 * the complete download rather than concurrent media-element range seeks.
 * Invalid responses fail closed: never interpret a failed read as missing
 * footage, and never submit a new generation from this helper. */
export async function acquireProjectVideoDecodeSource(
  url: string, signal?: AbortSignal, fetcher: typeof fetch = fetch, expected?: ClipByteIdentity,
): Promise<ProjectVideoDecodeSource> {
  signal?.throwIfAborted();
  const borrowed = { url, release: () => {} };
  const proof = expected === undefined ? undefined : requireClipByteIdentity(expected);
  if (!isImmutableProjectVideoArchive(url)) {
    if (proof) throw new ProjectVideoIntegrityError();
    return borrowed;
  }
  const deadline = AbortSignal.timeout(60_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const response = await awaitProviderResponse(() => fetcher(`${url}?download=1`, {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: active,
    }), active);
    const reject = (message: string): never => {
      discardProviderResponse(response);
      throw new Error(message);
    };
    if (response.status !== 200) {
      discardProviderResponse(response);
      throw new ProjectVideoReadError(`Archivclip konnte nicht vollständig geladen werden (HTTP ${response.status}). Keine Neuerzeugung.`, response.status);
    }
    const lengthHeader = response.headers.get('content-length');
    const length = Number(lengthHeader);
    const mimeType = response.headers.get('content-type')?.split(';')[0].trim();
    if (!lengthHeader || !/^\d+$/.test(lengthHeader) || !Number.isSafeInteger(length) || length < 1024 || length > 100 * 1024 * 1024 ||
        (mimeType !== 'video/mp4' && mimeType !== 'video/webm')) reject('Archivclip: ungültige Dateimetadaten. Keine Neuerzeugung.');
    const etag = response.headers.get('etag');
    if (proof && (length !== proof.sizeBytes || mimeType !== proof.contentType || etag !== `"${proof.sha256}"`)) {
      discardProviderResponse(response);
      throw new ProjectVideoIntegrityError();
    }
    if (length > MAX_LOCAL_ARCHIVE_DECODE_BYTES) {
      discardProviderResponse(response);
      return borrowed;
    }
    if (!etag || !/^"[a-f0-9]{64}"$/.test(etag)) reject('Archivclip: unveränderliche Dateiidentität fehlt.');
    const blob = await readProviderMedia(response, active, {
      maxBytes: length, mimeType: mimeType!, missingMessage: 'Archivclip: Videodaten fehlen.',
      oversizeMessage: 'Archivclip: tatsächliche Dateigröße stimmt nicht überein.',
    });
    if (blob.size !== length) throw new Error('Archivclip: unvollständiger Dateiabruf. Keine Neuerzeugung.');
    const bytes = await awaitVideoRead(() => blob.arrayBuffer(), active);
    const header = new Uint8Array(bytes, 0, 8);
    const valid = mimeType === 'video/mp4'
      ? header[4] === 102 && header[5] === 116 && header[6] === 121 && header[7] === 112
      : header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
    if (!valid && !proof) throw new Error('Archivclip: ungültiger Videoheader. Keine Neuerzeugung.');
    const digest = await awaitVideoRead(() => crypto.subtle.digest('SHA-256', bytes), active);
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (`"${hash}"` !== etag) {
      if (proof) throw new ProjectVideoCorruptPayloadError();
      throw new Error('Archivclip: Prüfsumme stimmt nicht überein. Keine Neuerzeugung.');
    }
    if (!valid) throw new Error('Archivclip: ungültiger Videoheader. Keine Neuerzeugung.');
    active.throwIfAborted();
    const localUrl = URL.createObjectURL(blob);
    let released = false;
    return { url: localUrl, release: () => { if (!released) { released = true; URL.revokeObjectURL(localUrl); } } };
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error('Archivclip: vollständiger Dateiabruf hat das Zeitlimit überschritten. Keine Neuerzeugung.', { cause: error });
    throw error;
  }
}
