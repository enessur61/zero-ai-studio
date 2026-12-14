import { createHash } from 'node:crypto';
import type { ZeroDatabase } from './store.ts';
import { isSafeProjectAssetUrl } from './safeProjectAssetUrl.ts';
import { MAX_ZIP_ENTRIES, MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES, MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES } from './zipExporter.ts';

const STATE = 'data/zero-studio-db.json';
const DIRECTORY = 'media/zero-inline/';
const FORMAT = 'zero-inline-media-v1';
const MARKER = 'zeroInlineMediaSha256';
const MIN_INLINE = 1024;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

function mediaType(key: string, parent: Record<string, unknown>) {
  if (key === 'audioDataUrl') return 'audio';
  if (key === 'imageUrl' || key === 'referenceImageUrl') return 'image';
  if (key === 'url') {
    if (parent.type === 'audio' || parent.type === 'music') return 'audio';
    if (parent.type === 'image' || parent.type === 'video') return parent.type;
  }
}

function validMedia(value: string, type: 'audio' | 'image' | 'video') {
  // Only ASCII URLs that need no escaping in JSON. This makes the byte
  // accounting exact before materialising repeated references.
  return value.length >= MIN_INLINE && value.length <= 16 * 1024 * 1024 &&
    /^data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/i.test(value) &&
    isSafeProjectAssetUrl(value, type);
}

/** Keep ordinary archives byte-compatible. Only move complete validated media
 * URLs; arbitrary oversized text or project metadata must still fail closed. */
export function appZipStateFiles(db: ZeroDatabase): Record<string, Buffer> {
  const original = JSON.stringify(db);
  if (original.includes('"' + MARKER + '":') || Object.hasOwn(db, 'zeroAppState')) throw new Error('Reservierter ZIP-Medienverweis im App-Zustand.');
  const bytes = Buffer.byteLength(original);
  if (bytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) throw new Error('App-Zustand überschreitet das ZIP-Gesamtlimit.');
  if (bytes <= MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
    const ordinary = JSON.stringify(db, null, 2);
    return { [STATE]: Buffer.from(Buffer.byteLength(ordinary) <= MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES ? ordinary : original) };
  }
  const files: Record<string, Buffer> = {};
  const known = new Map<string, { type: string; digest: string }>();
  let references = 0;
  const state = JSON.stringify(db, function (key, value: unknown) {
    if (typeof value !== 'string' || value.length < MIN_INLINE || !value.startsWith('data:')) return value;
    const type = mediaType(key, this);
    if (!type) return value;
    const cached = known.get(value);
    if (cached && cached.type !== type) throw new Error('Widersprüchliche ZIP-Medienzuordnung.');
    if (!cached && !validMedia(value, type)) return value;
    if (++references > MAX_ZIP_ENTRIES) throw new Error('Zu viele ZIP-Medienverweise.');
    const digest = cached?.digest ?? hash(value);
    if (!cached) {
      files[DIRECTORY + digest + '.txt'] = Buffer.from(value);
      known.set(value, { type, digest });
    }
    return { [MARKER]: digest };
  });
  if (!references || Buffer.byteLength(state) > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
    throw new Error('App-Daten überschreiten das Größenlimit einer ZIP-Datei.');
  }
  const envelope = JSON.stringify({ zeroAppState: FORMAT, bytes, sha256: hash(original), state: JSON.parse(state) });
  if (Buffer.byteLength(envelope) > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
    throw new Error('App-Daten überschreiten das Größenlimit einer ZIP-Datei.');
  }
  files[STATE] = Buffer.from(envelope);
  return files;
}

/** Called only after regular ZIP structure, CRC and size validation. References
 * resolve solely against verified entries, never against disk or a network. */
export function readAppZipState(files: ReadonlyMap<string, Buffer>): unknown {
  const entry = files.get(STATE);
  if (!entry) throw new Error('data/zero-studio-db.json fehlt im ZIP.');
  let markers = 0;
  const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(entry), (key, value: unknown) => {
    if (key === MARKER) markers++;
    return value;
  });
  let otherBytes = 0;
  let mediaCount = 0;
  for (const [path, file] of files) {
    if (path.startsWith(DIRECTORY)) mediaCount++;
    else if (path !== STATE) otherBytes += file.length;
  }
  if (!isRecord(parsed) || !Object.hasOwn(parsed, 'zeroAppState')) {
    if (mediaCount || markers) throw new Error('ZIP-Medien ohne App-Manifest.');
    return parsed;
  }
  const { zeroAppState, bytes, sha256, state } = parsed;
  if (zeroAppState !== FORMAT || Object.keys(parsed).length !== 4 || !isRecord(state) || !mediaCount ||
      typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES ||
      bytes + otherBytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('Ungültiges App-Manifest oder ZIP-Gesamtlimit überschritten.');
  }
  const packed = JSON.stringify(state);
  let expanded = Buffer.byteLength(packed);
  let references = 0;
  const used = new Map<string, { type: string; value: string }>();
  const restored: unknown = JSON.parse(packed, function (key, value: unknown) {
    if (!isRecord(value) || !Object.hasOwn(value, MARKER)) return value;
    const digest = value[MARKER];
    const type = mediaType(key, this);
    if (!type || Object.keys(value).length !== 1 || typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest) ||
        ++references > MAX_ZIP_ENTRIES) throw new Error('Ungültiger ZIP-Medienverweis.');
    const file = files.get(DIRECTORY + digest + '.txt');
    if (!file || file.length < MIN_INLINE) throw new Error('ZIP-Medium fehlt oder ist unvollständig.');
    expanded += file.length + 2 - JSON.stringify(value).length;
    if (expanded > bytes) throw new Error('ZIP-Medienverweise überschreiten die bestätigte Größe.');
    const cached = used.get(digest);
    if (cached) {
      if (cached.type !== type) throw new Error('Widersprüchliche ZIP-Medienzuordnung.');
      return cached.value;
    }
    const url = file.toString('utf8');
    if (hash(file) !== digest || url.length !== file.length || !validMedia(url, type)) throw new Error('ZIP-Medium ungültig oder verändert.');
    used.set(digest, { type, value: url });
    return url;
  });
  if (references !== markers || expanded !== bytes || used.size !== mediaCount || hash(JSON.stringify(restored)) !== sha256) {
    throw new Error('ZIP-Medienbestand oder App-Prüfsumme stimmt nicht mit dem Manifest überein.');
  }
  return restored;
}

/** Abort before publication if the generated archive lost a file, or if its
 * expanded state plus the remaining project exceeds the original total cap. */
export function checkAppZipReadback(expected: Record<string, Buffer>, files: ReadonlyMap<string, Buffer>) {
  if (!files.get(STATE)?.equals(expected[STATE])) throw new Error('ZIP-App-Zustand fehlt oder wurde verändert.');
  if (Object.keys(expected).length > 1 || [...files.keys()].some(path => path.startsWith(DIRECTORY))) readAppZipState(files);
}
