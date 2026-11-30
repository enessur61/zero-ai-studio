export interface Mp4TrackPresence {
  hasVideoTrack: boolean;
  hasAudioTrack: boolean;
  hasVideoSamples: boolean;
  hasAudioSamples: boolean;
  videoSampleCount: number;
  audioSampleCount: number;
  videoSampleBytes: number;
  audioSampleBytes: number;
}

interface Mp4Box { type: string; offset: number; size: number; headerSize: number; }
interface TrackInfo { id: number; kind: 'vide' | 'soun'; sampleCount: number; sampleBytes: number; }
interface SampleTable { sizes: number[]; chunkOffsets: number[]; samplesPerChunk: Array<{ firstChunk: number; count: number }>; }
const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const MAX_SAMPLE_COUNT = 5_000_000;

function readBoxHeader(data: Uint8Array, offset: number, availableBytes: number): Mp4Box {
  if (offset + 8 > data.length) throw new Error('MP4 enthält einen unvollständigen Box-Header.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const size32 = view.getUint32(offset);
  const type = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7]);
  let headerSize = 8;
  let size: number;
  if (size32 === 1) {
    if (offset + 16 > data.length) throw new Error('MP4 enthält einen unvollständigen Extended-Box-Header.');
    const extendedSize = view.getBigUint64(offset + 8);
    if (extendedSize > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('MP4-Box ist zu groß für eine sichere Prüfung.');
    size = Number(extendedSize);
    headerSize = 16;
  } else if (size32 === 0) size = availableBytes;
  else size = size32;
  if (size < headerSize || size > availableBytes) throw new Error(`MP4-Box ${type} besitzt eine ungültige Größe.`);
  return { type, offset, size, headerSize };
}

function listBoxes(data: Uint8Array, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let offset = start;
  while (offset < end) {
    const box = readBoxHeader(data, offset, end - offset);
    boxes.push(box);
    offset += box.size;
  }
  return boxes;
}
function children(data: Uint8Array, box: Mp4Box): Mp4Box[] {
  return listBoxes(data, box.offset + box.headerSize, box.offset + box.size);
}
function payload(box: Mp4Box): number { return box.offset + box.headerSize; }
function u32(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 4 > end) throw new Error('MP4 enthält ein abgeschnittenes 32-Bit-Feld.');
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset);
}
function i32(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 4 > end) throw new Error('MP4 enthält ein abgeschnittenes Offset-Feld.');
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getInt32(offset);
}
function u64(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 8 > end) throw new Error('MP4 enthält ein abgeschnittenes 64-Bit-Feld.');
  const value = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('MP4-Offset überschreitet die sichere Ganzzahlgrenze.');
  return Number(value);
}
function handlerType(data: Uint8Array, box: Mp4Box): string | null {
  const p = payload(box);
  if (box.size < box.headerSize + 12) return null;
  return String.fromCharCode(data[p + 8], data[p + 9], data[p + 10], data[p + 11]);
}
function trackIdFromTkhd(data: Uint8Array, box: Mp4Box): number {
  const p = payload(box);
  if (p + 4 > box.offset + box.size) throw new Error('MP4-tkhd ist unvollständig.');
  const version = data[p];
  const idOffset = p + (version === 1 ? 20 : 12);
  return u32(data, idOffset, box.offset + box.size);
}
function parseSampleDescriptionCount(data: Uint8Array, box: Mp4Box): number {
  const p = payload(box);
  const count = u32(data, p + 4, box.offset + box.size);
  if (count > 1000) throw new Error('MP4 enthält eine unplausible Anzahl an Sample-Beschreibungen.');
  const entries = listBoxes(data, p + 8, box.offset + box.size);
  if (entries.length !== count) throw new Error('MP4-stsd Sample-Beschreibungen sind unvollständig.');
  return count;
}
function parseSampleSizes(data: Uint8Array, stbl: Mp4Box): number[] {
  const boxes = children(data, stbl);
  const stsz = boxes.find((box) => box.type === 'stsz');
  const stz2 = boxes.find((box) => box.type === 'stz2');
  if (stsz) {
    const p = payload(stsz), end = stsz.offset + stsz.size;
    const constantSize = u32(data, p + 4, end);
    const count = u32(data, p + 8, end);
    if (count > MAX_SAMPLE_COUNT) throw new Error('MP4 Sample-Anzahl überschreitet das sichere Prüflimit.');
    if (constantSize > 0) return Array(count).fill(constantSize);
    if (p + 12 + count * 4 > end) throw new Error('MP4-stsz Sample-Größen sind abgeschnitten.');
    return Array.from({ length: count }, (_, i) => u32(data, p + 12 + i * 4, end));
  }
  if (stz2) {
    const p = payload(stz2), end = stz2.offset + stz2.size;
    const fieldSize = data[p + 7];
    const count = u32(data, p + 8, end);
    if (count > MAX_SAMPLE_COUNT || ![4, 8, 16].includes(fieldSize)) throw new Error('MP4-stz2 besitzt ungültige Sample-Größen.');
    const bytesNeeded = fieldSize === 4 ? Math.ceil(count / 2) : count * (fieldSize / 8);
    if (p + 12 + bytesNeeded > end) throw new Error('MP4-stz2 Sample-Größen sind abgeschnitten.');
    const sizes: number[] = [];
    for (let i = 0; i < count; i++) {
      const byteOffset = p + 12 + (fieldSize === 4 ? Math.floor(i / 2) : i * (fieldSize / 8));
      const size = fieldSize === 4
        ? (i % 2 === 0 ? data[byteOffset] >> 4 : data[byteOffset] & 0x0f)
        : fieldSize === 8 ? data[byteOffset] : new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(byteOffset);
      sizes.push(size);
    }
    return sizes;
  }
  return [];
}
function parseChunkOffsets(data: Uint8Array, stbl: Mp4Box): number[] {
  const box = children(data, stbl).find((item) => item.type === 'stco' || item.type === 'co64');
  if (!box) return [];
  const p = payload(box), end = box.offset + box.size, count = u32(data, p + 4, end);
  if (count > MAX_SAMPLE_COUNT) throw new Error('MP4 enthält zu viele Chunk-Offsets.');
  const wide = box.type === 'co64', stride = wide ? 8 : 4;
  if (p + 8 + count * stride > end) throw new Error('MP4 Chunk-Offsets sind abgeschnitten.');
  return Array.from({ length: count }, (_, i) => wide ? u64(data, p + 8 + i * stride, end) : u32(data, p + 8 + i * stride, end));
}
function parseSamplesPerChunk(data: Uint8Array, stbl: Mp4Box): Array<{ firstChunk: number; count: number }> {
  const box = children(data, stbl).find((item) => item.type === 'stsc');
  if (!box) return [];
  const p = payload(box), end = box.offset + box.size, count = u32(data, p + 4, end);
  if (count > MAX_SAMPLE_COUNT || p + 8 + count * 12 > end) throw new Error('MP4-stsc Chunk-Zuordnung ist ungültig.');
  return Array.from({ length: count }, (_, i) => ({
    firstChunk: u32(data, p + 8 + i * 12, end),
    count: u32(data, p + 12 + i * 12, end),
  }));
}
function addClassicSamples(data: Uint8Array, stbl: Mp4Box, mdatRanges: Array<{ start: number; end: number }>): { count: number; bytes: number } {
  const boxes = children(data, stbl);
  const stsd = boxes.find((box) => box.type === 'stsd');
  if (!stsd || parseSampleDescriptionCount(data, stsd) === 0) return { count: 0, bytes: 0 };
  const sizes = parseSampleSizes(data, stbl);
  if (!sizes.length) return { count: 0, bytes: 0 };
  if (sizes.some((size) => size <= 0)) throw new Error('MP4 enthält Samples ohne Nutzdaten-Größe.');
  const offsets = parseChunkOffsets(data, stbl);
  const mapping = parseSamplesPerChunk(data, stbl);
  if (!offsets.length || !mapping.length) throw new Error('MP4 Sample-Tabelle enthält keine vollständige Chunk-Zuordnung.');
  let sampleIndex = 0, totalBytes = 0;
  for (let chunkIndex = 1; chunkIndex <= offsets.length; chunkIndex++) {
    let entry = mapping[0];
    for (const candidate of mapping) {
      if (candidate.firstChunk <= chunkIndex) entry = candidate;
      else break;
    }
    if (entry.firstChunk > chunkIndex || entry.count <= 0) throw new Error('MP4-stsc Chunk-Zuordnung ist ungültig.');
    const chunkStart = offsets[chunkIndex - 1];
    let chunkBytes = 0;
    for (let n = 0; n < entry.count && sampleIndex < sizes.length; n++, sampleIndex++) chunkBytes += sizes[sampleIndex];
    if (chunkBytes <= 0) continue;
    const contained = mdatRanges.some((range) => chunkStart >= range.start && chunkStart + chunkBytes <= range.end);
    if (!contained) throw new Error('MP4 Sample-Chunk verweist nicht auf vorhandene mdat-Nutzdaten.');
    totalBytes += chunkBytes;
  }
  if (sampleIndex !== sizes.length) throw new Error('MP4 Sample-Anzahl stimmt nicht mit der Chunk-Tabelle überein.');
  return { count: sizes.length, bytes: totalBytes };
}
function parseTrexDefaults(data: Uint8Array, moov: Mp4Box): Map<number, number> {
  const defaults = new Map<number, number>();
  const mvex = children(data, moov).find((box) => box.type === 'mvex');
  if (!mvex) return defaults;
  for (const trex of children(data, mvex).filter((box) => box.type === 'trex')) {
    const p = payload(trex), end = trex.offset + trex.size;
    defaults.set(u32(data, p + 4, end), u32(data, p + 12, end));
  }
  return defaults;
}
function parseTfhd(data: Uint8Array, box: Mp4Box): { trackId: number; defaultSize: number; baseOffset: number | null; defaultBaseIsMoof: boolean } {
  const p = payload(box), end = box.offset + box.size;
  const flags = (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3];
  const trackId = u32(data, p + 4, end);
  let cursor = p + 8, baseOffset: number | null = null, defaultSize = 0;
  if (flags & 0x000001) { baseOffset = u64(data, cursor, end); cursor += 8; }
  if (flags & 0x000002) cursor += 4;
  if (flags & 0x000008) cursor += 4;
  if (flags & 0x000010) { defaultSize = u32(data, cursor, end); cursor += 4; }
  return { trackId, defaultSize, baseOffset, defaultBaseIsMoof: Boolean(flags & 0x020000) };
}
function parseFragmentRun(data: Uint8Array, box: Mp4Box, defaultSize: number, baseOffset: number | null, moofOffset: number, mdatRanges: Array<{ start: number; end: number }>): { count: number; bytes: number } {
  const p = payload(box), end = box.offset + box.size;
  const flags = (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3];
  const count = u32(data, p + 4, end);
  if (!count || count > MAX_SAMPLE_COUNT) throw new Error('MP4-Fragment enthält keine oder zu viele Samples.');
  let cursor = p + 8;
  if (!(flags & 0x000001)) throw new Error('MP4-Fragment enthält keinen überprüfbaren Daten-Offset.');
  const dataOffset = i32(data, cursor, end); cursor += 4;
  if (flags & 0x000004) cursor += 4;
  const sampleStart = (baseOffset ?? moofOffset) + dataOffset;
  let totalBytes = 0;
  for (let i = 0; i < count; i++) {
    if (flags & 0x000100) cursor += 4;
    const sampleSize = flags & 0x000200 ? u32(data, cursor, end) : defaultSize;
    if (flags & 0x000200) cursor += 4;
    if (flags & 0x000400) cursor += 4;
    if (flags & 0x000800) cursor += 4;
    if (sampleSize <= 0) throw new Error('MP4-Fragment enthält ein Sample ohne nachweisbare Nutzdaten-Größe.');
    totalBytes += sampleSize;
  }
  if (cursor > end) throw new Error('MP4-trun Sample-Einträge sind abgeschnitten.');
  const contained = mdatRanges.some((range) => sampleStart >= range.start && sampleStart + totalBytes <= range.end);
  if (!contained) throw new Error('MP4-Fragment-Samples verweisen nicht auf vorhandene mdat-Nutzdaten.');
  return { count, bytes: totalBytes };
}

/** Inspects classic sample tables and fragmented MP4 runs without reading large mdat payloads. */
export async function inspectMp4Tracks(blob: Blob): Promise<Mp4TrackPresence> {
  let offset = 0, foundFtyp = false, moovBytes: Uint8Array | null = null, moovOffset = 0, moovHeaderSize = 8;
  const moofBoxes: Mp4Box[] = [], mdatRanges: Array<{ start: number; end: number }> = [];
  while (offset < blob.size) {
    const remaining = blob.size - offset;
    const headerBytes = new Uint8Array(await blob.slice(offset, Math.min(blob.size, offset + 16)).arrayBuffer());
    const box = readBoxHeader(headerBytes, 0, remaining);
    if (box.type === 'ftyp') foundFtyp = true;
    if (box.type === 'moov') {
      if (box.size > MAX_MOOV_BYTES) throw new Error('MP4-Metadaten überschreiten das sichere Prüflimit.');
      moovOffset = offset; moovHeaderSize = box.headerSize;
      moovBytes = new Uint8Array(await blob.slice(offset, offset + box.size).arrayBuffer());
    }
    if (box.type === 'moof') moofBoxes.push(box);
    if (box.type === 'mdat') mdatRanges.push({ start: offset + box.headerSize, end: offset + box.size });
    offset += box.size;
  }
  if (!foundFtyp || !moovBytes || !mdatRanges.length) throw new Error('MP4 ist unvollständig: ftyp, moov oder mdat fehlen.');
  const moov = readBoxHeader(moovBytes, 0, moovBytes.length);
  const tracks: TrackInfo[] = [];
  for (const trak of children(moovBytes, moov).filter((box) => box.type === 'trak')) {
    const trakBoxes = children(moovBytes, trak);
    const tkhd = trakBoxes.find((box) => box.type === 'tkhd');
    const mdia = trakBoxes.find((box) => box.type === 'mdia');
    if (!tkhd || !mdia) continue;
    const mdiaBoxes = children(moovBytes, mdia);
    const hdlr = mdiaBoxes.find((box) => box.type === 'hdlr');
    const kind = hdlr ? handlerType(moovBytes, hdlr) : null;
    if (kind !== 'vide' && kind !== 'soun') continue;
    const minf = mdiaBoxes.find((box) => box.type === 'minf');
    const stbl = minf ? children(moovBytes, minf).find((box) => box.type === 'stbl') : undefined;
    const samples = stbl ? addClassicSamples(moovBytes, stbl, mdatRanges) : { count: 0, bytes: 0 };
    tracks.push({ id: trackIdFromTkhd(moovBytes, tkhd), kind, sampleCount: samples.count, sampleBytes: samples.bytes });
  }
  const defaults = parseTrexDefaults(moovBytes, moov);
  for (const moof of moofBoxes) {
    const moofBytes = new Uint8Array(await blob.slice(moof.offset, moof.offset + moof.size).arrayBuffer());
    const moofLocal = readBoxHeader(moofBytes, 0, moofBytes.length);
    for (const traf of children(moofBytes, moofLocal).filter((box) => box.type === 'traf')) {
      const trafBoxes = children(moofBytes, traf);
      const tfhdBox = trafBoxes.find((box) => box.type === 'tfhd');
      if (!tfhdBox) continue;
      const tfhd = parseTfhd(moofBytes, tfhdBox);
      const track = tracks.find((item) => item.id === tfhd.trackId);
      if (!track) continue;
      const base = tfhd.baseOffset ?? (tfhd.defaultBaseIsMoof ? moof.offset : null);
      for (const trun of trafBoxes.filter((box) => box.type === 'trun')) {
        const run = parseFragmentRun(moofBytes, trun, tfhd.defaultSize || defaults.get(tfhd.trackId) || 0, base, moof.offset, mdatRanges);
        track.sampleCount += run.count;
        track.sampleBytes += run.bytes;
      }
    }
  }
  const audio = tracks.filter((track) => track.kind === 'soun');
  const video = tracks.filter((track) => track.kind === 'vide');
  const audioSampleCount = audio.reduce((sum, track) => sum + track.sampleCount, 0);
  const videoSampleCount = video.reduce((sum, track) => sum + track.sampleCount, 0);
  const audioSampleBytes = audio.reduce((sum, track) => sum + track.sampleBytes, 0);
  const videoSampleBytes = video.reduce((sum, track) => sum + track.sampleBytes, 0);
  return {
    hasVideoTrack: video.length > 0, hasAudioTrack: audio.length > 0,
    hasVideoSamples: videoSampleCount > 0 && videoSampleBytes > 0,
    hasAudioSamples: audioSampleCount > 0 && audioSampleBytes > 0,
    videoSampleCount, audioSampleCount, videoSampleBytes, audioSampleBytes,
  };
}
