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

interface Box { type: string; offset: number; size: number; headerSize: number }
interface Track {
  id: number;
  kind: 'vide' | 'soun';
  sampleCount: number;
  sampleBytes: number;
  sampleDescriptionCount: number;
}
interface SampleDescription { count: number }
interface FragmentDefaults { descriptionIndex: number; sampleSize: number }
interface MdatRange { start: number; end: number }
interface RunResult { count: number; bytes: number; end: number }

const MAX_META = 64 * 1024 * 1024;
const MAX_SAMPLES = 5_000_000;

function boxHeader(data: Uint8Array, offset: number, available: number): Box {
  if (offset < 0 || offset + 8 > data.length) throw Error('MP4 enthält einen unvollständigen Box-Header.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const size32 = view.getUint32(offset);
  const type = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7]);
  let size = size32;
  let headerSize = 8;
  if (size32 === 1) {
    if (offset + 16 > data.length) throw Error('MP4 enthält einen unvollständigen Extended-Box-Header.');
    const extended = view.getBigUint64(offset + 8);
    if (extended > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('MP4-Box ist zu groß.');
    size = Number(extended);
    headerSize = 16;
  } else if (size32 === 0) {
    size = available;
  }
  if (size < headerSize || size > available) throw Error(`MP4-Box ${type} besitzt eine ungültige Größe.`);
  return { type, offset, size, headerSize };
}

function boxes(data: Uint8Array, start: number, end: number): Box[] {
  const result: Box[] = [];
  let offset = start;
  while (offset < end) {
    const box = boxHeader(data, offset, end - offset);
    result.push(box);
    offset += box.size;
  }
  if (offset !== end) throw Error('MP4-Boxliste endet an einer ungültigen Position.');
  return result;
}
function children(data: Uint8Array, box: Box): Box[] {
  return boxes(data, box.offset + box.headerSize, box.offset + box.size);
}
function payload(box: Box): number { return box.offset + box.headerSize; }
function u32(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 4 > end) throw Error('MP4-Feld abgeschnitten.');
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset);
}
function i32(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 4 > end) throw Error('MP4-Offset abgeschnitten.');
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getInt32(offset);
}
function u64(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 8 > end) throw Error('MP4-Offset abgeschnitten.');
  const value = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('MP4-Offset zu groß.');
  return Number(value);
}
function skip(data: Uint8Array, offset: number, amount: number, end: number): number {
  const next = offset + amount;
  if (!Number.isSafeInteger(next) || offset < 0 || amount < 0 || next > end) throw Error('MP4-Feld abgeschnitten.');
  return next;
}
function fullFlags(data: Uint8Array, box: Box): number {
  const q = payload(box);
  if (q + 4 > box.offset + box.size) throw Error('MP4-FullBox-Header abgeschnitten.');
  return (data[q + 1] << 16) | (data[q + 2] << 8) | data[q + 3];
}
function handler(data: Uint8Array, box: Box): string {
  const q = payload(box);
  if (q + 12 > box.offset + box.size) throw Error('MP4-hdlr-Box abgeschnitten.');
  return String.fromCharCode(data[q + 8], data[q + 9], data[q + 10], data[q + 11]);
}
function trackId(data: Uint8Array, box: Box): number {
  const q = payload(box);
  if (q >= box.offset + box.size) throw Error('MP4-tkhd-Box abgeschnitten.');
  const version = data[q];
  if (version !== 0 && version !== 1) throw Error('MP4-tkhd-Version wird nicht unterstützt.');
  return u32(data, q + (version === 1 ? 20 : 12), box.offset + box.size);
}

function sampleSizes(data: Uint8Array, stbl: Box): number[] {
  const list = children(data, stbl);
  const stsz = list.filter((box) => box.type === 'stsz');
  const stz2 = list.filter((box) => box.type === 'stz2');
  if (stsz.length > 1 || stz2.length > 1 || (stsz.length && stz2.length)) {
    throw Error('MP4 enthält mehrdeutige Sample-Größentabellen.');
  }
  const table = stsz[0] ?? stz2[0];
  if (!table) return [];
  const q = payload(table);
  const end = table.offset + table.size;
  if (table.type === 'stsz') {
    const constantSize = u32(data, q + 4, end);
    const count = u32(data, q + 8, end);
    if (count > MAX_SAMPLES) throw Error('MP4 Sample-Limit überschritten.');
    if (constantSize) return Array(count).fill(constantSize);
    if (q + 12 + count * 4 > end) throw Error('MP4-stsz abgeschnitten.');
    return Array.from({ length: count }, (_, index) => u32(data, q + 12 + index * 4, end));
  }
  const fieldSize = data[q + 7];
  const count = u32(data, q + 8, end);
  if (count > MAX_SAMPLES || ![4, 8, 16].includes(fieldSize)) throw Error('MP4-stz2 ungültig.');
  const packedBytes = fieldSize === 4 ? Math.ceil(count / 2) : count * (fieldSize / 8);
  if (q + 12 + packedBytes > end) throw Error('MP4-stz2 abgeschnitten.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Array.from({ length: count }, (_, index) => {
    const at = q + 12 + (fieldSize === 4 ? Math.floor(index / 2) : index * (fieldSize / 8));
    return fieldSize === 4
      ? (index % 2 === 0 ? data[at] >> 4 : data[at] & 15)
      : fieldSize === 8 ? data[at] : view.getUint16(at);
  });
}

function sampleDescription(data: Uint8Array, stbl: Box): SampleDescription {
  const matches = children(data, stbl).filter((box) => box.type === 'stsd');
  if (matches.length !== 1) throw Error('MP4-Track benötigt genau eine stsd-Sample-Beschreibung.');
  const box = matches[0];
  const q = payload(box);
  const end = box.offset + box.size;
  const count = u32(data, q + 4, end);
  const entries = boxes(data, q + 8, end);
  if (!count || entries.length !== count) throw Error('MP4-stsd enthält keine vollständigen Sample-Beschreibungen.');
  return { count };
}

function classicSamples(data: Uint8Array, stbl: Box, mdats: MdatRange[]) {
  const descriptions = sampleDescription(data, stbl);
  const sizes = sampleSizes(data, stbl);
  if (!sizes.length) return { count: 0, bytes: 0 };
  if (sizes.some((size) => size <= 0)) throw Error('MP4 enthält Samples ohne Nutzdaten-Größe.');

  const list = children(data, stbl);
  const chunkTables = list.filter((box) => box.type === 'stco' || box.type === 'co64');
  const stscTables = list.filter((box) => box.type === 'stsc');
  if (chunkTables.length !== 1 || stscTables.length !== 1) throw Error('MP4 Sample-Tabelle ohne eindeutige Chunk-Zuordnung.');
  const chunkTable = chunkTables[0];
  const q = payload(chunkTable);
  const end = chunkTable.offset + chunkTable.size;
  const wide = chunkTable.type === 'co64';
  const chunkCount = u32(data, q + 4, end);
  const stride = wide ? 8 : 4;
  if (chunkCount > MAX_SAMPLES || q + 8 + chunkCount * stride > end) throw Error('MP4 Chunk-Offsets ungültig.');
  const offsets = Array.from({ length: chunkCount }, (_, index) =>
    wide ? u64(data, q + 8 + index * 8, end) : u32(data, q + 8 + index * 4, end)
  );

  const stsc = stscTables[0];
  const r = payload(stsc);
  const stscEnd = stsc.offset + stsc.size;
  const entryCount = u32(data, r + 4, stscEnd);
  if (!entryCount || entryCount > MAX_SAMPLES || r + 8 + entryCount * 12 > stscEnd) throw Error('MP4-stsc ungültig.');
  const entries = Array.from({ length: entryCount }, (_, index) => ({
    firstChunk: u32(data, r + 8 + index * 12, stscEnd),
    samplesPerChunk: u32(data, r + 12 + index * 12, stscEnd),
    descriptionIndex: u32(data, r + 16 + index * 12, stscEnd),
  }));
  if (entries[0].firstChunk !== 1 || entries[entries.length - 1].firstChunk > chunkCount || entries.some((entry, index) =>
    entry.firstChunk < 1 || !entry.samplesPerChunk || !entry.descriptionIndex ||
    entry.descriptionIndex > descriptions.count ||
    (index > 0 && entry.firstChunk <= entries[index - 1].firstChunk)
  )) throw Error('MP4-stsc besitzt ungültige Chunk- oder Sample-Beschreibungsindizes.');

  let sampleIndex = 0;
  let totalBytes = 0;
  let mappingIndex = 0;
  for (let chunk = 1; chunk <= offsets.length; chunk++) {
    while (mappingIndex + 1 < entries.length && entries[mappingIndex + 1].firstChunk <= chunk) mappingIndex++;
    const mapping = entries[mappingIndex];
    if (chunk < mapping.firstChunk) throw Error('MP4-stsc deckt einen Chunk nicht ab.');
    if (sampleIndex + mapping.samplesPerChunk > sizes.length) {
      throw Error('MP4-stsc erwartet mehr Samples in einem Chunk als stsz/stz2 bereitstellt.');
    }
    let chunkBytes = 0;
    for (let index = 0; index < mapping.samplesPerChunk; index++, sampleIndex++) {
      chunkBytes += sizes[sampleIndex];
      if (!Number.isSafeInteger(chunkBytes)) throw Error('MP4 Sample-Größe überschreitet sichere Ganzzahlgrenzen.');
    }
    const chunkEnd = offsets[chunk - 1] + chunkBytes;
    if (!Number.isSafeInteger(chunkEnd) || (chunkBytes > 0 && !mdats.some((mdat) =>
      offsets[chunk - 1] >= mdat.start && chunkEnd <= mdat.end
    ))) throw Error('MP4 Sample-Chunk verweist nicht auf mdat-Nutzdaten.');
    totalBytes += chunkBytes;
    if (!Number.isSafeInteger(totalBytes)) throw Error('MP4 Sample-Größe überschreitet sichere Ganzzahlgrenzen.');
  }
  if (sampleIndex !== sizes.length) throw Error('MP4 Sample-Anzahl stimmt nicht mit stsc überein.');
  return { count: sizes.length, bytes: totalBytes };
}

function trexDefaults(data: Uint8Array, moov: Box): Map<number, FragmentDefaults> {
  const mvex = children(data, moov).filter((box) => box.type === 'mvex');
  if (mvex.length > 1) throw Error('MP4 enthält mehrere mvex-Container.');
  const defaults = new Map<number, FragmentDefaults>();
  if (mvex[0]) {
    for (const trex of children(data, mvex[0]).filter((box) => box.type === 'trex')) {
      const q = payload(trex);
      const end = trex.offset + trex.size;
      if (data[q] !== 0) throw Error('MP4-trex-Version wird nicht unterstützt.');
      const id = u32(data, q + 4, end);
      if (defaults.has(id)) throw Error('MP4 enthält doppelte trex-Defaults für einen Track.');
      defaults.set(id, { descriptionIndex: u32(data, q + 8, end), sampleSize: u32(data, q + 16, end) });
    }
  }
  return defaults;
}

function tfhdInfo(data: Uint8Array, box: Box) {
  const q = payload(box);
  const end = box.offset + box.size;
  const flags = fullFlags(data, box);
  if (data[q] !== 0 || (flags & ~0x03003b) !== 0 || ((flags & 0x000001) && (flags & 0x020000))) {
    throw Error('MP4-tfhd verwendet eine ungültige Version oder Flag-Kombination.');
  }
  const id = u32(data, q + 4, end);
  if (!id) throw Error('MP4-tfhd enthält eine ungültige Track-ID.');
  let cursor = q + 8;
  let baseOffset: number | null = null;
  let descriptionIndex: number | null = null;
  let defaultSampleSize: number | null = null;
  if (flags & 0x000001) { baseOffset = u64(data, cursor, end); cursor += 8; }
  if (flags & 0x000002) { descriptionIndex = u32(data, cursor, end); cursor += 4; }
  if (flags & 0x000008) cursor = skip(data, cursor, 4, end);
  if (flags & 0x000010) { defaultSampleSize = u32(data, cursor, end); cursor += 4; }
  if (flags & 0x000020) cursor = skip(data, cursor, 4, end);
  if (cursor > end) throw Error('MP4-tfhd abgeschnitten.');
  return {
    id,
    baseOffset,
    descriptionIndex,
    defaultSampleSize,
    defaultBaseIsMoof: Boolean(flags & 0x020000),
  };
}

function fragmentRun(
  data: Uint8Array,
  box: Box,
  defaultSampleSize: number,
  baseOffset: number,
  previousRunEnd: number | null,
  mdats: MdatRange[]
): RunResult {
  const q = payload(box);
  const end = box.offset + box.size;
  const flags = fullFlags(data, box);
  const version = data[q];
  if ((version !== 0 && version !== 1) || (flags & ~0x000f05) !== 0 || ((flags & 0x000004) && (flags & 0x000400))) {
    throw Error('MP4-trun verwendet eine ungültige Version oder Flag-Kombination.');
  }
  const count = u32(data, q + 4, end);
  if (count > MAX_SAMPLES) throw Error('MP4-Fragment-Sample-Limit überschritten.');
  let cursor = q + 8;
  let dataOffset: number | null = null;
  if (flags & 0x000001) { dataOffset = i32(data, cursor, end); cursor += 4; }
  if (flags & 0x000004) cursor = skip(data, cursor, 4, end);
  const start = dataOffset !== null
    ? baseOffset + dataOffset
    : previousRunEnd ?? baseOffset;
  if (!Number.isSafeInteger(start) || start < 0) throw Error('MP4-Fragment besitzt einen ungültigen Datenstart.');

  let byteCount = 0;
  for (let index = 0; index < count; index++) {
    if (flags & 0x000100) cursor = skip(data, cursor, 4, end);
    const size = flags & 0x000200 ? u32(data, cursor, end) : defaultSampleSize;
    if (flags & 0x000200) cursor += 4;
    if (flags & 0x000400) cursor = skip(data, cursor, 4, end);
    if (flags & 0x000800) cursor = skip(data, cursor, 4, end);
    if (!size) throw Error('MP4-Fragment-Sample ohne nachweisbare Größe.');
    byteCount += size;
    if (!Number.isSafeInteger(byteCount)) throw Error('MP4-Fragment-Sample-Größe überschreitet sichere Ganzzahlgrenzen.');
  }
  if (cursor > end) throw Error('MP4-trun ist abgeschnitten.');
  const runEnd = start + byteCount;
  if (!Number.isSafeInteger(runEnd) || (byteCount > 0 && !mdats.some((mdat) =>
    start >= mdat.start && runEnd <= mdat.end
  ))) throw Error('MP4-Fragment-Samples verweisen nicht auf mdat-Nutzdaten.');
  return { count, bytes: byteCount, end: runEnd };
}

export async function inspectMp4Tracks(blob: Blob): Promise<Mp4TrackPresence> {
  let offset = 0;
  let hasFtyp = false;
  let moovBytes: Uint8Array | null = null;
  let moovHeaderSize = 8;
  const moofs: Box[] = [];
  const mdats: MdatRange[] = [];

  while (offset < blob.size) {
    const remaining = blob.size - offset;
    const header = new Uint8Array(await blob.slice(offset, Math.min(blob.size, offset + 16)).arrayBuffer());
    const box = boxHeader(header, 0, remaining);
    if (box.type === 'ftyp') hasFtyp = true;
    if (box.type === 'moov') {
      if (moovBytes) throw Error('MP4 enthält mehrere moov-Container.');
      if (box.size > MAX_META) throw Error('MP4-Metadaten zu groß.');
      moovHeaderSize = box.headerSize;
      moovBytes = new Uint8Array(await blob.slice(offset, offset + box.size).arrayBuffer());
    }
    if (box.type === 'moof') {
      if (box.size > MAX_META) throw Error('MP4-Fragment-Metadaten zu groß.');
      moofs.push({ ...box, offset });
    }
    if (box.type === 'mdat') mdats.push({ start: offset + box.headerSize, end: offset + box.size });
    offset += box.size;
  }
  if (!hasFtyp || !moovBytes || !mdats.length) throw Error('MP4 unvollständig: ftyp, moov oder mdat fehlen.');

  const moov = boxHeader(moovBytes, 0, moovBytes.length);
  if (moov.headerSize !== moovHeaderSize) throw Error('MP4-moov Header inkonsistent.');
  const tracks: Track[] = [];
  for (const trak of children(moovBytes, moov).filter((box) => box.type === 'trak')) {
    const parts = children(moovBytes, trak);
    const tkhd = parts.find((box) => box.type === 'tkhd');
    const mdia = parts.find((box) => box.type === 'mdia');
    if (!tkhd || !mdia) continue;
    const mediaParts = children(moovBytes, mdia);
    const hdlr = mediaParts.find((box) => box.type === 'hdlr');
    const kind = hdlr ? handler(moovBytes, hdlr) : '';
    if (kind !== 'vide' && kind !== 'soun') continue;
    const minf = mediaParts.find((box) => box.type === 'minf');
    const stbl = minf ? children(moovBytes, minf).find((box) => box.type === 'stbl') : undefined;
    if (!stbl) throw Error('MP4-Track besitzt keine Sample-Tabelle.');
    const samples = classicSamples(moovBytes, stbl, mdats);
    tracks.push({
      id: trackId(moovBytes, tkhd),
      kind,
      sampleCount: samples.count,
      sampleBytes: samples.bytes,
      sampleDescriptionCount: sampleDescription(moovBytes, stbl).count,
    });
  }

  const defaults = trexDefaults(moovBytes, moov);
  for (const moof of moofs) {
    const fragmentBytes = new Uint8Array(await blob.slice(moof.offset, moof.offset + moof.size).arrayBuffer());
    const localMoof = boxHeader(fragmentBytes, 0, fragmentBytes.length);
    let previousTrafDataEnd: number | null = null;
    const trafs = children(fragmentBytes, localMoof).filter((box) => box.type === 'traf');
    for (let trafIndex = 0; trafIndex < trafs.length; trafIndex++) {
      const traf = trafs[trafIndex];
      const parts = children(fragmentBytes, traf);
      const tfhds = parts.filter((box) => box.type === 'tfhd');
      if (tfhds.length !== 1) throw Error('MP4-traf benötigt genau einen tfhd-Header.');
      const info = tfhdInfo(fragmentBytes, tfhds[0]);
      const track = tracks.find((candidate) => candidate.id === info.id);
      if (!track) throw Error('MP4-Fragment verweist auf einen unbekannten Track.');
      const trex = defaults.get(info.id);
      const descriptionIndex = info.descriptionIndex ?? trex?.descriptionIndex ?? 0;
      if (!descriptionIndex || descriptionIndex > track.sampleDescriptionCount) {
        throw Error('MP4-Fragment verwendet einen ungültigen Sample-Beschreibungsindex.');
      }
      const baseOffset = info.baseOffset ??
        (info.defaultBaseIsMoof || trafIndex === 0 ? moof.offset : previousTrafDataEnd);
      if (baseOffset === null || baseOffset === undefined) {
        throw Error('MP4-Fragment besitzt keinen eindeutig ableitbaren impliziten Basis-Offset.');
      }
      const defaultSize = info.defaultSampleSize ?? trex?.sampleSize ?? 0;
      let previousRunEnd: number | null = null;
      let trafDataEnd: number | null = null;
      for (const trun of parts.filter((box) => box.type === 'trun')) {
        const run = fragmentRun(fragmentBytes, trun, defaultSize, baseOffset, previousRunEnd, mdats);
        previousRunEnd = run.end;
        trafDataEnd = trafDataEnd === null ? run.end : Math.max(trafDataEnd, run.end);
        track.sampleCount += run.count;
        track.sampleBytes += run.bytes;
        if (!Number.isSafeInteger(track.sampleCount) || !Number.isSafeInteger(track.sampleBytes)) {
          throw Error('MP4-Fragment-Sample-Summen überschreiten sichere Ganzzahlgrenzen.');
        }
      }
      if (trafDataEnd !== null) previousTrafDataEnd = trafDataEnd;
    }
  }

  const audio = tracks.filter((track) => track.kind === 'soun');
  const video = tracks.filter((track) => track.kind === 'vide');
  const audioSampleCount = audio.reduce((sum, track) => sum + track.sampleCount, 0);
  const videoSampleCount = video.reduce((sum, track) => sum + track.sampleCount, 0);
  const audioSampleBytes = audio.reduce((sum, track) => sum + track.sampleBytes, 0);
  const videoSampleBytes = video.reduce((sum, track) => sum + track.sampleBytes, 0);
  return {
    hasVideoTrack: video.length > 0,
    hasAudioTrack: audio.length > 0,
    hasVideoSamples: videoSampleCount > 0 && videoSampleBytes > 0,
    hasAudioSamples: audioSampleCount > 0 && audioSampleBytes > 0,
    videoSampleCount,
    audioSampleCount,
    videoSampleBytes,
    audioSampleBytes,
  };
}
