import { readVideoBlobRange, throwIfVideoAborted } from './videoValidation.ts';

// A narrow finalizer for local MediaRecorder WebM output. No re-encoding,
// no repair of arbitrary imported files, no guessed duration or index rewrite.
export const MAX_LOCAL_MONTAGE_BYTES = 64 * 1024 * 1024;
const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, INFO = 0x1549a966, TRACKS = 0x1654ae6b, CLUSTER = 0x1f43b675;
const DURATION = 0x4489, SCALE = 0x2ad7b1;
type Element = { id: number; start: number; data: number; end: number; unknown: boolean; idBytes: number };
const invalid = () => new Error('Lokale WebM-Zeitachse konnte nicht sicher abgeschlossen werden. Bitte MP4 oder ein kompatibles Browserformat verwenden.');

function vint(bytes: Uint8Array, offset: number, limit: number, isId = false): { value: bigint; length: number; unknown: boolean } {
  if (offset >= limit || !bytes[offset]) throw invalid();
  let length = 1, bit = 128;
  while (!(bytes[offset] & bit)) { bit >>= 1; length++; }
  if (length > (isId ? 4 : 8) || offset + length > limit) throw invalid();
  let value = BigInt(isId ? bytes[offset] : bytes[offset] & (bit - 1));
  for (let i = 1; i < length; i++) value = (value << 8n) | BigInt(bytes[offset + i]);
  return { value, length, unknown: !isId && value === (1n << BigInt(7 * length)) - 1n };
}
function element(bytes: Uint8Array, start: number, limit: number): Element {
  const id = vint(bytes, start, limit, true);
  const size = vint(bytes, start + id.length, limit);
  const data = start + id.length + size.length;
  if (!size.unknown && size.value > BigInt(limit - data)) throw invalid();
  return { id: Number(id.value), start, data, end: size.unknown ? limit : data + Number(size.value), unknown: size.unknown, idBytes: id.length };
}
function children(bytes: Uint8Array, parent: Element, max = 256): Element[] {
  const items: Element[] = [];
  for (let p = parent.data; p < parent.end;) {
    if (items.length >= max) throw invalid();
    const child = element(bytes, p, parent.end);
    if (child.unknown) throw invalid();
    items.push(child); p = child.end;
  }
  return items;
}
function one(items: readonly Element[], id: number): Element {
  const selected = items.filter(item => item.id === id);
  if (selected.length !== 1) throw invalid();
  return selected[0];
}
function uint(bytes: Uint8Array, entry: Element): number {
  if (entry.end <= entry.data || entry.end - entry.data > 6) throw invalid();
  let result = 0;
  for (let p = entry.data; p < entry.end; p++) result = result * 256 + bytes[p];
  return result;
}
function text(bytes: Uint8Array, entry: Element): string {
  if (entry.end - entry.data > 128) throw invalid();
  return new TextDecoder().decode(bytes.subarray(entry.data, entry.end));
}
function encodeSize(size: number): Uint8Array<ArrayBuffer> {
  let length = 1;
  while (BigInt(size) >= (1n << BigInt(7 * length)) - 1n) length++;
  let n = BigInt(size) | (1n << BigInt(7 * length));
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
}

type Track = { type: number; timestamps: number[] };
function parseTracks(bytes: Uint8Array, entry: Element, hasAudio: boolean): Map<number, Track> {
  const entries = children(bytes, entry, 2);
  const tracks = new Map<number, Track>();
  for (const track of entries) {
    if (track.id !== 0xae) throw invalid();
    const fields = children(bytes, track, 32);
    // Chromium's TrackEntry metadata and codec private bytes have no segment
    // position references; reject CRCs and unexpected track-level elements.
    if (fields.some(field => ![0xd7,0x73c5,0x83,0x55ee,0x86,0xe0,0xe1,0x63a2,0x23e383,0x56aa,0x56bb,0x9c,0x88].includes(field.id))) throw invalid();
    const id = uint(bytes, one(fields, 0xd7)), type = uint(bytes, one(fields, 0x83));
    const codec = text(bytes, one(fields, 0x86));
    if (!id || id > 127 || tracks.has(id) || (type === 1 ? !['V_VP8','V_VP9'].includes(codec) : type === 2 ? codec !== 'A_OPUS' : true)) throw invalid();
    tracks.set(id, { type, timestamps: [] });
  }
  if ([...tracks.values()].filter(track => track.type === 1).length !== 1 || [...tracks.values()].filter(track => track.type === 2).length !== (hasAudio ? 1 : 0)) throw invalid();
  return tracks;
}
function addBlock(bytes: Uint8Array, block: Element, base: number, tracks: Map<number, Track>, expectedMs: number): void {
  const number = vint(bytes, block.data, block.end);
  const offset = block.data + number.length;
  if (number.unknown || number.value > 127n || offset + 3 >= block.end || (bytes[offset + 2] & 6)) throw invalid(); // no lacing
  const track = tracks.get(Number(number.value));
  if (!track) throw invalid();
  let relative = bytes[offset] * 256 + bytes[offset + 1];
  if (relative >= 32768) relative -= 65536;
  const timestamp = base + relative;
  const previous = track.timestamps.at(-1);
  if (timestamp < 0 || timestamp > expectedMs + 300 || (previous !== undefined && (timestamp < previous || timestamp - previous > (track.type === 1 ? 500 : 300)))) throw invalid();
  track.timestamps.push(timestamp);
}
function scanCluster(bytes: Uint8Array, cluster: Element, tracks: Map<number, Track>, expectedMs: number, previousBase: number): { next: number; base: number } {
  let base: number | undefined;
  let p = cluster.data, blocks = 0;
  while (p < cluster.end) {
    const child = element(bytes, p, cluster.end);
    // Unknown-size streaming clusters end at the next cluster header. Only
    // these known media elements are accepted: no Cues, SeekHead, Position,
    // PrevSize, CRC or other segment-offset data is rewritten.
    if (cluster.unknown && child.id === CLUSTER) break;
    if (child.unknown) throw invalid();
    if (child.id === 0xe7) {
      if (base !== undefined) throw invalid();
      base = uint(bytes, child);
      if (base < previousBase || base > expectedMs + 300) throw invalid();
    } else {
      if (base === undefined || ++blocks > 10000) throw invalid();
      if (child.id === 0xa3) addBlock(bytes, child, base, tracks, expectedMs);
      else if (child.id === 0xa0) {
        const group = children(bytes, child, 8);
        if (group.some(item => ![0xa1,0x75a1,0xfb,0x9b,0x75a2].includes(item.id))) throw invalid();
        addBlock(bytes, one(group, 0xa1), base, tracks, expectedMs);
      } else throw invalid();
    }
    p = child.end;
  }
  if (base === undefined || !blocks || p <= cluster.data) throw invalid();
  return { next: p, base };
}
function measuredDuration(tracks: Map<number, Track>, expectedMs: number): number {
  let end = 0;
  for (const { type, timestamps } of tracks.values()) {
    if (timestamps.length < Math.max(2, Math.floor(expectedMs / 1000 * (type === 1 ? 5 : 10))) || timestamps[0] > 300) throw invalid();
    const tail = timestamps.slice(-9);
    const differences = tail.slice(1).map((value, i) => value - tail[i]).filter(value => value > 0).sort((a,b) => a-b);
    if (!differences.length) throw invalid();
    const lastDelta = differences[Math.floor(differences.length / 2)];
    const trackEnd = timestamps.at(-1)! + lastDelta;
    if (Math.abs(trackEnd - expectedMs) > 250) throw invalid();
    end = Math.max(end, trackEnd);
  }
  return end;
}

/** Repair only the missing Duration of a short, index-free, actual local
 * MediaRecorder WebM stream. Packet bytes stay intact. The browser decoder
 * and output audio check still run; timing metadata alone proves no playback. */
export async function finalizeMontageWebm(blob: Blob, expectedSeconds: number, hasAudio: boolean, signal?: AbortSignal): Promise<Blob> {
  throwIfVideoAborted(signal);
  if (blob.type !== 'video/webm' || blob.size < 64 || blob.size + 16 > MAX_LOCAL_MONTAGE_BYTES || !Number.isInteger(expectedSeconds) || expectedSeconds < 2 || expectedSeconds > 60) throw invalid();
  const bytes = await readVideoBlobRange(blob, 0, blob.size, signal);
  const header = element(bytes, 0, bytes.length);
  if (header.id !== EBML || header.unknown || text(bytes, one(children(bytes, header), 0x4282)) !== 'webm') throw invalid();
  const segment = element(bytes, header.end, bytes.length);
  if (segment.id !== SEGMENT || segment.end !== bytes.length) throw invalid();
  const info = element(bytes, segment.data, segment.end);
  if (info.id !== INFO || info.unknown || info.end - info.data > 4096) throw invalid();
  const fields = children(bytes, info, 32);
  // Already-finalized recorder files retain their own duration and bytes.
  // The unchanged decoder later validates the actual media duration.
  if (fields.some(item => item.id === DURATION)) { one(fields, DURATION); return blob; }
  // Inserting before indexed media would invalidate positions. Restrict the
  // no-duration repair to an unknown-size Segment and known Info fields.
  if (!segment.unknown || fields.some(item => ![SCALE,0x4d80,0x5741].includes(item.id)) || uint(bytes, one(fields, SCALE)) !== 1000000) throw invalid();
  const trackEntry = element(bytes, info.end, segment.end);
  if (trackEntry.id !== TRACKS || trackEntry.unknown) throw invalid();
  const tracks = parseTracks(bytes, trackEntry, hasAudio);
  let base = -1, clusters = 0;
  for (let offset = trackEntry.end; offset < segment.end;) {
    throwIfVideoAborted(signal);
    if (++clusters > 256) throw invalid();
    const cluster = element(bytes, offset, segment.end);
    if (cluster.id !== CLUSTER) throw invalid();
    const scanned = scanCluster(bytes, cluster, tracks, expectedSeconds * 1000, base);
    offset = scanned.next; base = scanned.base;
  }
  if (!clusters) throw invalid();
  const duration = measuredDuration(tracks, expectedSeconds * 1000);
  const durationField = new Uint8Array(11);
  durationField.set([0x44,0x89,0x88]);
  new DataView(durationField.buffer).setFloat64(3, duration, false);
  const size = encodeSize(info.end - info.data + durationField.length);
  throwIfVideoAborted(signal);
  return new Blob([blob.slice(0, info.start + info.idBytes), size, blob.slice(info.data, info.end), durationField, blob.slice(info.end)], { type: 'video/webm' });
}
