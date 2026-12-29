import { MAX_VIDEO_EXPORT_BYTES, readVideoBlobRange, throwIfVideoAborted } from './videoValidation.ts';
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
  codec: SampleDescription['codec'];
  firstSampleSync: boolean | null;
}
interface SampleDescription { count: number; codec: 'avc1' | 'avc3' | 'mp4a' | 'Opus' }
interface Mp4TrackLayout { tracks: Mp4TrackPresence; audioCodec: SampleDescription['codec'] | null }
interface FragmentDefaults { descriptionIndex: number; sampleSize: number; sampleFlags: number }
interface MdatRange { start: number; end: number }
interface RunResult { count: number; bytes: number; start: number; end: number; firstSampleFlags: number }
interface ClaimedRange { start: number; end: number; label: string }

const MAX_META = 64 * 1024 * 1024;
const MAX_SAMPLES = 5_000_000;

function containsFourcc(data: Uint8Array, value: string): boolean {
  const bytes = Array.from(value, (character) => character.charCodeAt(0));
  for (let index = 0; index <= data.length - bytes.length; index++) {
    let match = true;
    for (let byte = 0; byte < bytes.length; byte++) if (data[index + byte] !== bytes[byte]) { match = false; break; }
    if (match) return true;
  }
  return false;
}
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
function u16(data: Uint8Array, offset: number, end: number): number {
  if (offset < 0 || offset + 2 > end) throw Error('MP4-16-Bit-Feld abgeschnitten.');
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(offset);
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
    if (fullFlags(data, table) !== 0) throw Error('MP4-stsz enthält nicht unterstützte Flags.');
    const constantSize = u32(data, q + 4, end);
    const count = u32(data, q + 8, end);
    if (count > MAX_SAMPLES) throw Error('MP4 Sample-Limit überschritten.');
    if (constantSize) {
      if (q + 12 !== end) throw Error('MP4-stsz-Konstantgrößentabelle enthält Zusatzdaten.');
      return Array(count).fill(constantSize);
    }
    if (q + 12 + count * 4 !== end) throw Error('MP4-stsz abgeschnitten oder enthält Zusatzdaten.');
    return Array.from({ length: count }, (_, index) => u32(data, q + 12 + index * 4, end));
  }
  if (fullFlags(data, table) !== 0) throw Error('MP4-stz2 enthält nicht unterstützte Flags.');
  const fieldSize = data[q + 7];
  const count = u32(data, q + 8, end);
  if (count > MAX_SAMPLES || ![4, 8, 16].includes(fieldSize)) throw Error('MP4-stz2 ungültig.');
  const packedBytes = fieldSize === 4 ? Math.ceil(count / 2) : count * (fieldSize / 8);
  if (q + 12 + packedBytes !== end) throw Error('MP4-stz2 abgeschnitten oder enthält Zusatzdaten.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Array.from({ length: count }, (_, index) => {
    const at = q + 12 + (fieldSize === 4 ? Math.floor(index / 2) : index * (fieldSize / 8));
    return fieldSize === 4
      ? (index % 2 === 0 ? data[at] >> 4 : data[at] & 15)
      : fieldSize === 8 ? data[at] : view.getUint16(at);
  });
}


function descriptor(data: Uint8Array, offset: number, end: number) {
  if (offset >= end) throw Error('MP4-esds-Descriptor abgeschnitten.');
  const tag = data[offset++];
  let length = 0, complete = false;
  for (let index = 0; index < 4; index++) {
    if (offset >= end) throw Error('MP4-esds-Descriptorlänge abgeschnitten.');
    const byte = data[offset++];
    length = length * 128 + (byte & 0x7f);
    if (!Number.isSafeInteger(length)) throw Error('MP4-esds-Descriptor ist zu groß.');
    if (!(byte & 0x80)) { complete = true; break; }
  }
  if (!complete || offset + length > end) throw Error('MP4-esds-Descriptor besitzt eine ungültige Länge.');
  return { tag, start: offset, end: offset + length, next: offset + length };
}
function audioSpecificConfig(data: Uint8Array, start: number, end: number) {
  if (end - start < 2) throw Error('MP4-AAC AudioSpecificConfig ist abgeschnitten.');
  let bit = 0;
  const read = (count: number) => {
    if (bit + count > (end - start) * 8) throw Error('MP4-AAC AudioSpecificConfig ist abgeschnitten.');
    let value = 0;
    for (let index = 0; index < count; index++, bit++) value = (value << 1) | ((data[start + (bit >> 3)] >> (7 - (bit & 7))) & 1);
    return value;
  };
  let objectType = read(5);
  if (objectType === 31) objectType = 32 + read(6);
  if (objectType !== 2) throw Error('MP4-AAC AudioObjectType ' + objectType + ' wird nicht als Safari AAC-LC akzeptiert.');
  const frequencyIndex = read(4);
  const frequencies = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const sampleRate = frequencyIndex === 15 ? read(24) : frequencies[frequencyIndex];
  if (!sampleRate || frequencyIndex === 13 || frequencyIndex === 14) throw Error('MP4-AAC besitzt eine ungültige Samplingfrequenz.');
  const channelConfiguration = read(4);
  const channelCounts = [0, 1, 2, 3, 4, 5, 6, 8];
  const channels = channelCounts[channelConfiguration];
  if (!channels) throw Error('MP4-AAC Channel Configuration 0 oder reservierter Wert wird nicht unterstützt.');
  read(1);
  const dependsOnCoreCoder = read(1), extensionFlag = read(1);
  if (dependsOnCoreCoder || extensionFlag) throw Error('MP4-AAC-LC verwendet nicht unterstützte GASpecificConfig-Erweiterungen.');
  return { sampleRate, channels };
}
function parseEsds(data: Uint8Array, box: Box) {
  const q = payload(box), end = box.offset + box.size;
  if (q + 4 > end || data[q] !== 0 || fullFlags(data, box) !== 0) throw Error('MP4-esds-Version oder Flags werden nicht unterstützt.');
  const root = descriptor(data, q + 4, end);
  if (root.tag !== 0x03 || root.next !== end) throw Error('MP4-esds benötigt genau einen vollständigen ES_Descriptor.');
  let cursor = root.start;
  if (cursor + 3 > root.end) throw Error('MP4-ES_Descriptor ist abgeschnitten.');
  cursor += 2;
  const esFlags = data[cursor++];
  if (esFlags & 0x80) cursor = skip(data, cursor, 2, root.end);
  if (esFlags & 0x40) {
    if (cursor >= root.end) throw Error('MP4-ES_Descriptor URL-Länge fehlt.');
    cursor = skip(data, cursor, 1 + data[cursor], root.end);
  }
  if (esFlags & 0x20) cursor = skip(data, cursor, 2, root.end);
  let decoderConfig: ReturnType<typeof descriptor> | null = null;
  let scan = cursor;
  while (scan < root.end) {
    const item = descriptor(data, scan, root.end);
    if (item.tag === 0x04) {
      if (decoderConfig) throw Error('MP4-esds enthält mehrere DecoderConfigDescriptor.');
      decoderConfig = item;
    }
    scan = item.next;
  }
  if (!decoderConfig) throw Error('MP4-esds besitzt keinen DecoderConfigDescriptor.');
  const dc = decoderConfig.start;
  if (dc + 13 > decoderConfig.end) throw Error('MP4-DecoderConfigDescriptor ist abgeschnitten.');
  const objectType = data[dc], stream = data[dc + 1];
  // Both registered object types can carry AAC-LC. The AudioSpecificConfig
  // below must independently confirm LC, sample rate, and channel layout.
  // Some browser recordings clear the reserved low bit of MPEG-4 audio's
  // stream byte. 0x14 still identifies downstream audio (stream type 5).
  const downstreamAudio = stream === 0x15 || (objectType === 0x40 && stream === 0x14);
  if ((objectType !== 0x40 && objectType !== 0x67) || !downstreamAudio) {
    const hex = (byte: number) => '0x' + byte.toString(16).padStart(2, '0');
    throw Error(`MP4-esds: AAC-LC-Audiostream nicht unterstützt (Objekttyp ${hex(objectType)}, Streamkennung ${hex(stream)}).`);
  }
  scan = dc + 13;
  let asc: ReturnType<typeof descriptor> | null = null;
  while (scan < decoderConfig.end) {
    const item = descriptor(data, scan, decoderConfig.end);
    if (item.tag === 0x05) {
      if (asc) throw Error('MP4-esds enthält mehrere DecoderSpecificInfo-Elemente.');
      asc = item;
    }
    scan = item.next;
  }
  if (!asc) throw Error('MP4-esds besitzt keine AAC AudioSpecificConfig.');
  return audioSpecificConfig(data, asc.start, asc.end);
}
function parseAvcC(data: Uint8Array, box: Box, sampleEntryType: string) {
  const q = payload(box), end = box.offset + box.size;
  if (end - q < 7 || data[q] !== 1) throw Error('MP4-avcC besitzt keine gültige AVCDecoderConfigurationRecord-Version.');
  if ((data[q + 4] & 0xfc) !== 0xfc || (data[q + 5] & 0xe0) !== 0xe0 || (data[q + 4] & 3) === 2) {
    throw Error('MP4-avcC enthält ungültige Reserved- oder NAL-Length-Felder.');
  }
  const profile = data[q + 1], compatibility = data[q + 2], level = data[q + 3];
  const spsCount = data[q + 5] & 0x1f;
  let cursor = q + 6;
  const sps: Uint8Array[] = [];
  for (let index = 0; index < spsCount; index++) {
    const length = u16(data, cursor, end); cursor += 2;
    if (length < 4 || cursor + length > end) throw Error('MP4-avcC enthält eine abgeschnittene/zu kurze SPS.');
    const nal = data.slice(cursor, cursor + length); cursor += length;
    if ((nal[0] & 0x80) || (nal[0] & 0x1f) !== 7 || nal[1] !== profile || nal[2] !== compatibility || nal[3] !== level) {
      throw Error('MP4-avcC SPS-NAL passt nicht zum deklarierten AVC-Profil/Level.');
    }
    sps.push(nal);
  }
  if (cursor >= end) throw Error('MP4-avcC enthält keine PPS-Anzahl.');
  const ppsCount = data[cursor++];
  const pps: Uint8Array[] = [];
  for (let index = 0; index < ppsCount; index++) {
    const length = u16(data, cursor, end); cursor += 2;
    if (length < 2 || cursor + length > end) throw Error('MP4-avcC enthält eine abgeschnittene/zu kurze PPS.');
    const nal = data[cursor];
    if ((nal & 0x80) || (nal & 0x1f) !== 8) throw Error('MP4-avcC enthält eine ungültige PPS-NAL-Einheit.');
    pps.push(data.slice(cursor, cursor + length)); cursor += length;
  }
  if (sampleEntryType === 'avc1' && (!sps.length || !pps.length)) throw Error('MP4-avc1 benötigt SPS- und PPS-Konfiguration.');
  if (cursor < end) {
    const highProfiles = new Set([44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 144, 244]);
    if (!highProfiles.has(profile) || end - cursor < 4 ||
      (data[cursor] & 0xfc) !== 0xfc || (data[cursor + 1] & 0xf8) !== 0xf8 ||
      (data[cursor + 2] & 0xf8) !== 0xf8) {
      throw Error('MP4-avcC enthält nicht interpretierte oder ungültige Profil-Erweiterungsdaten.');
    }
    const extensionCount = data[cursor + 3]; cursor += 4;
    for (let index = 0; index < extensionCount; index++) {
      const length = u16(data, cursor, end); cursor += 2;
      if (length < 2 || cursor + length > end || (data[cursor] & 0x1f) !== 13) throw Error('MP4-avcC enthält eine ungültige SPS-Extension.');
      cursor += length;
    }
    if (cursor !== end) throw Error('MP4-avcC enthält zusätzliche unbekannte Daten.');
  }
  return { profile, level };
}

function sampleDescription(data: Uint8Array, stbl: Box, minf: Box, kind: 'vide' | 'soun', allowRecorderOpus: boolean): SampleDescription {
  const matches = children(data, stbl).filter((box) => box.type === 'stsd');
  if (matches.length !== 1) throw Error('MP4-Track benötigt genau eine stsd-Sample-Beschreibung.');
  const box = matches[0];
  const q = payload(box);
  const end = box.offset + box.size;
  if (fullFlags(data, box) !== 0) throw Error('MP4-stsd enthält nicht unterstützte Flags.');
  const count = u32(data, q + 4, end);
  const entries = boxes(data, q + 8, end);
  if (count !== 1 || entries.length !== count) throw Error('MP4-stsd muss genau eine eindeutig unterstützte Sample-Beschreibung enthalten.');
  const entry = entries[0];
  if (entry.type === 'encv' || entry.type === 'enca') throw Error('MP4-verschlüsselte Sample-Beschreibungen werden nicht unterstützt.');
  if (kind === 'vide' && entry.type !== 'avc1' && entry.type !== 'avc3') {
    throw Error('ZERO unterstützt für MP4-Video derzeit nur AVC/H.264 Sample-Entries avc1 und avc3.');
  }
  if (kind === 'soun' && entry.type !== 'mp4a' && !(allowRecorderOpus && entry.type === 'Opus')) {
    throw Error('ZERO unterstützt für MP4-Audio derzeit nur AAC-LC Sample-Entries mp4a.');
  }
  const entryPayload = payload(entry), entryEnd = entry.offset + entry.size;
  if (entryPayload + 8 > entryEnd) throw Error('MP4-Sample-Beschreibung enthält keinen vollständigen data_reference_index.');
  const dataReferenceIndex = u16(data, entryPayload + 6, entryEnd);
  if (!dataReferenceIndex) throw Error('MP4-Sample-Beschreibung verweist auf einen ungültigen Datenreferenzindex.');
  const dinfs = children(data, minf).filter((child) => child.type === 'dinf');
  if (dinfs.length > 1) throw Error('MP4-minf enthält mehrere dinf-Container.');
  if (!dinfs.length && dataReferenceIndex !== 1) throw Error('MP4-Sample-Beschreibung verweist ohne dref-Tabelle auf eine unbekannte Datenreferenz.');
  if (dinfs.length === 1) {
    const drefs = children(data, dinfs[0]).filter((child) => child.type === 'dref');
    if (drefs.length !== 1) throw Error('MP4-dinf benötigt genau eine dref-Tabelle.');
    const dref = drefs[0], dq = payload(dref), de = dref.offset + dref.size;
    if (data[dq] !== 0 || fullFlags(data, dref) !== 0) throw Error('MP4-dref-Version oder -Flags werden nicht unterstützt.');
    const referenceCount = u32(data, dq + 4, de), references = boxes(data, dq + 8, de);
    if (references.length !== referenceCount || dataReferenceIndex > references.length) throw Error('MP4-data_reference_index liegt außerhalb der dref-Tabelle.');
    const reference = references[dataReferenceIndex - 1], rq = payload(reference), re = reference.offset + reference.size;
    // Chromium writes a null terminator for its empty self-contained location.
    const emptyLocation = rq + 4 === re || (rq + 5 === re && data[rq + 4] === 0);
    if (reference.type !== 'url ' || data[rq] !== 0 || fullFlags(data, reference) !== 1 || !emptyLocation) {
      throw Error('MP4 verwendet eine externe oder nicht unterstützte Datenreferenz; nur self-contained mdat-Daten werden akzeptiert.');
    }
  }

  if (kind === 'vide') {
    const fixedEnd = entryPayload + 78;
    if (fixedEnd > entryEnd) throw Error('MP4-AVC Sample-Entry ist vor den Codec-Konfigurationsboxen abgeschnitten.');
    const width = u16(data, entryPayload + 24, entryEnd), height = u16(data, entryPayload + 26, entryEnd);
    if (!width || !height || width > 16384 || height > 16384) throw Error('MP4-AVC Sample-Entry besitzt ungültige Bildabmessungen.');
    const codecBoxes = boxes(data, fixedEnd, entryEnd).filter((child) => child.type === 'avcC');
    if (codecBoxes.length !== 1) throw Error('MP4-avc1/avc3 benötigt genau eine avcC-Konfiguration.');
    parseAvcC(data, codecBoxes[0], entry.type);
  } else {
    if (entryPayload + 28 > entryEnd) throw Error('MP4-mp4a Sample-Entry ist abgeschnitten.');
    const version = u16(data, entryPayload + 8, entryEnd);
    const childOffset = version === 0 ? entryPayload + 28 : version === 1 ? entryPayload + 44 : -1;
    if (childOffset < 0 || childOffset > entryEnd) throw Error('MP4-mp4a Sample-Entry-Version wird nicht unterstützt.');
    const channels = u16(data, entryPayload + 16, entryEnd);
    const sampleRateFixed = u32(data, entryPayload + 24, entryEnd);
    const sampleRate = sampleRateFixed >>> 16;
    if (!channels || !sampleRate || (sampleRateFixed & 0xffff) !== 0) throw Error('MP4-mp4a besitzt ungültige Kanal- oder Samplingfrequenzfelder.');
    const configBoxes = boxes(data, childOffset, entryEnd);
    if (entry.type === 'Opus') {
      // Opus is permitted only for the temporary, locally convertible
      // recorder input. Verify the actual dOps, local data reference and
      // sample mapping; the final public inspector stays AAC-LC-only.
      const opus = configBoxes.filter(child => child.type === 'dOps');
      if (opus.length !== 1 || configBoxes.some(child => child.type === 'esds') || sampleRate !== 48000) {
        throw Error('MP4-Opus benötigt eine eindeutige dOps-Konfiguration und 48-kHz-Sampletakt.');
      }
      const oq = payload(opus[0]), oe = opus[0].offset + opus[0].size;
      if (oe - oq < 11 || data[oq] !== 0 || data[oq + 1] !== channels) {
        throw Error('MP4-Opus dOps-Version oder Kanalzahl ist ungültig.');
      }
      const family = data[oq + 10];
      if (family === 0) {
        if (oe - oq !== 11 || channels > 2) throw Error('MP4-Opus dOps-Kanalzuordnung ist ungültig.');
      } else {
        if (oe - oq !== 13 + channels) throw Error('MP4-Opus dOps-Kanalzuordnung ist unvollständig.');
        const streams = data[oq + 11], coupled = data[oq + 12];
        if (!streams || coupled > streams || streams + coupled > 255 ||
            data.subarray(oq + 13, oe).some(channel => channel !== 255 && channel >= streams + coupled)) {
          throw Error('MP4-Opus dOps-Kanalzuordnung ist ungültig.');
        }
      }
    } else {
      const esdsBoxes = configBoxes.filter((child) => child.type === 'esds');
      if (esdsBoxes.length !== 1) throw Error('MP4-mp4a benötigt genau eine esds-Decoderkonfiguration.');
      const config = parseEsds(data, esdsBoxes[0]);
      if (config.sampleRate !== sampleRate || config.channels !== channels) {
        throw Error('MP4-mp4a AudioSampleEntry stimmt nicht mit AAC AudioSpecificConfig überein.');
      }
    }
  }
  return { count, codec: entry.type as SampleDescription['codec'] };
}
function classicChunkTables(data: Uint8Array, list: Box[], descriptionCount: number) {
  const chunkTables = list.filter((box) => box.type === 'stco' || box.type === 'co64');
  const stscTables = list.filter((box) => box.type === 'stsc');
  if (chunkTables.length !== 1 || stscTables.length !== 1) throw Error('MP4 Sample-Tabelle ohne eindeutige Chunk-Zuordnung.');
  const chunkTable = chunkTables[0];
  const q = payload(chunkTable);
  const end = chunkTable.offset + chunkTable.size;
  const wide = chunkTable.type === 'co64';
  if (fullFlags(data, chunkTable) !== 0) throw Error('MP4-stco/co64 enthält nicht unterstützte Flags.');
  const chunkCount = u32(data, q + 4, end);
  const stride = wide ? 8 : 4;
  if (chunkCount > MAX_SAMPLES || q + 8 + chunkCount * stride !== end) throw Error('MP4 Chunk-Offsets ungültig.');
  const offsets = Array.from({ length: chunkCount }, (_, index) =>
    wide ? u64(data, q + 8 + index * 8, end) : u32(data, q + 8 + index * 4, end)
  );

  const stsc = stscTables[0];
  const r = payload(stsc);
  const stscEnd = stsc.offset + stsc.size;
  if (fullFlags(data, stsc) !== 0) throw Error('MP4-stsc enthält nicht unterstützte Flags.');
  const entryCount = u32(data, r + 4, stscEnd);
  if (!entryCount || entryCount > MAX_SAMPLES || r + 8 + entryCount * 12 !== stscEnd) throw Error('MP4-stsc ungültig.');
  const entries = Array.from({ length: entryCount }, (_, index) => ({
    firstChunk: u32(data, r + 8 + index * 12, stscEnd),
    samplesPerChunk: u32(data, r + 12 + index * 12, stscEnd),
    descriptionIndex: u32(data, r + 16 + index * 12, stscEnd),
  }));
  if (entries[0].firstChunk !== 1 || entries[entries.length - 1].firstChunk > chunkCount || entries.some((entry, index) =>
    entry.firstChunk < 1 || !entry.samplesPerChunk || !entry.descriptionIndex ||
    entry.descriptionIndex > descriptionCount ||
    (index > 0 && entry.firstChunk <= entries[index - 1].firstChunk)
  )) throw Error('MP4-stsc besitzt ungültige Chunk- oder Sample-Beschreibungsindizes.');
  return { chunkTable, stsc, offsets, entries };
}

/** Read the bounded header of our two-track fast-start writer. This is
 * deliberately narrower than inspectMp4Tracks and never replaces it. */
export function reservedMp4Index(data: Uint8Array, fileSize: number) {
  const invalid = () => Error('Unerwarteter MP4-Index des gesprochenen Storyboards.');
  if (fileSize > MAX_VIDEO_EXPORT_BYTES || data.length > fileSize) throw invalid();
  const top = boxes(data, 0, fileSize);
  if (top.map(box => box.type).join() !== 'ftyp,moov,free,mdat') throw invalid();
  const [, moov, free, mdat] = top;
  if (payload(mdat) > data.length) throw invalid();
  function one(parent: Box, type: string) {
    const matches = children(data, parent).filter(box => box.type === type);
    if (matches.length !== 1) throw invalid();
    return matches[0];
  }
  const tracks = children(data, moov).filter(box => box.type === 'trak').map(trak => {
    const mdia = one(trak, 'mdia'), minf = one(mdia, 'minf'), stbl = one(minf, 'stbl');
    const kind = handler(data, one(mdia, 'hdlr'));
    const { offsets, entries, stsc, chunkTable } = classicChunkTables(data, children(data, stbl), 1);
    const parents = [moov, trak, mdia, minf, stbl];
    if (chunkTable.type !== 'stco' || [free, ...parents, chunkTable, stsc].some(box => box.headerSize !== 8)) throw invalid();
    const sizes = sampleSizes(data, stbl);
    const count = entries[0].samplesPerChunk;
    if (count > sizes.length || sizes.some(n => !n)) throw invalid();
    const start = offsets[0], end = start + sizes.slice(0, count).reduce((sum, size) => sum + size, 0);
    if (start < payload(mdat) || end > fileSize || offsets.some((n, i) => n >= fileSize || (i && n <= offsets[i - 1]))) throw invalid();
    return { kind, parents, sizes, offsets, entries, stsc, stco: chunkTable, count, start, end };
  });
  const audio = tracks.find(track => track.kind === 'soun');
  const video = tracks.find(track => track.kind === 'vide');
  if (tracks.length !== 2 || !audio || !video) throw invalid();
  return { free, mdat, audio, video };
}

function classicSamples(data: Uint8Array, stbl: Box, descriptions: SampleDescription, mdats: MdatRange[], claimed: ClaimedRange[]) {
  const sizes = sampleSizes(data, stbl);
  if (!sizes.length) return { count: 0, bytes: 0, firstSampleSync: null };
  if (sizes.some((size) => size <= 0)) throw Error('MP4 enthält Samples ohne Nutzdaten-Größe.');
  const list = children(data, stbl);
  const { offsets, entries } = classicChunkTables(data, list, descriptions.count);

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
    ))) throw Error('MP4 Sample-Chunk verweist nicht vollständig auf eine mdat-Nutzdatenbox.');
    if (chunkBytes > 0) claimed.push({ start: offsets[chunk - 1], end: chunkEnd, label: 'classic chunk' });
    totalBytes += chunkBytes;
    if (!Number.isSafeInteger(totalBytes)) throw Error('MP4 Sample-Größe überschreitet sichere Ganzzahlgrenzen.');
  }
  if (sampleIndex !== sizes.length) throw Error('MP4 Sample-Anzahl stimmt nicht mit stsc überein.');
  const syncTables = list.filter((box) => box.type === 'stss');
  if (syncTables.length > 1) throw Error('MP4-Track enthält mehrere stss-Sync-Sample-Tabellen.');
  let firstSampleSync = true;
  if (syncTables.length) {
    const sync = syncTables[0], sq = payload(sync), se = sync.offset + sync.size;
    if (fullFlags(data, sync) !== 0) throw Error('MP4-stss enthält nicht unterstützte Flags.');
    const syncCount = u32(data, sq + 4, se);
    if (sq + 8 + syncCount * 4 !== se || syncCount > sizes.length) throw Error('MP4-stss besitzt eine ungültige Sample-Anzahl.');
    let previous = 0;
    for (let index = 0; index < syncCount; index++) {
      const sampleNumber = u32(data, sq + 8 + index * 4, se);
      if (!sampleNumber || sampleNumber > sizes.length || sampleNumber <= previous) throw Error('MP4-stss enthält ungültige oder unsortierte Sync-Sample-Indizes.');
      if (index === 0) firstSampleSync = sampleNumber === 1;
      previous = sampleNumber;
    }
    if (!syncCount) firstSampleSync = false;
  }
  return { count: sizes.length, bytes: totalBytes, firstSampleSync };
}

function trexDefaults(data: Uint8Array, moov: Box): Map<number, FragmentDefaults> {
  const mvex = children(data, moov).filter((box) => box.type === 'mvex');
  if (mvex.length > 1) throw Error('MP4 enthält mehrere mvex-Container.');
  const defaults = new Map<number, FragmentDefaults>();
  if (mvex[0]) {
    for (const trex of children(data, mvex[0]).filter((box) => box.type === 'trex')) {
      const q = payload(trex);
      const end = trex.offset + trex.size;
      if (data[q] !== 0 || fullFlags(data, trex) !== 0 || q + 24 !== end) throw Error('MP4-trex-Version, Flags oder Länge werden nicht unterstützt.');
      const id = u32(data, q + 4, end);
      if (!id || u32(data, q + 8, end) !== 1) throw Error('MP4-trex enthält eine ungültige Track-ID oder Sample-Beschreibung.');
      if (defaults.has(id)) throw Error('MP4 enthält doppelte trex-Defaults für einen Track.');
      defaults.set(id, { descriptionIndex: u32(data, q + 8, end), sampleSize: u32(data, q + 16, end), sampleFlags: u32(data, q + 20, end) });
    }
  }
  return defaults;
}

function tfhdInfo(data: Uint8Array, box: Box) {
  const q = payload(box);
  const end = box.offset + box.size;
  const flags = fullFlags(data, box);
  if (data[q] !== 0 || (flags & ~0x03003b) !== 0) {
    throw Error('MP4-tfhd verwendet eine ungültige Version oder Flag-Kombination.');
  }
  const id = u32(data, q + 4, end);
  if (!id) throw Error('MP4-tfhd enthält eine ungültige Track-ID.');
  let cursor = q + 8;
  let baseOffset: number | null = null;
  let descriptionIndex: number | null = null;
  let defaultSampleSize: number | null = null;
  let defaultSampleFlags: number | null = null;
  if (flags & 0x000001) { baseOffset = u64(data, cursor, end); cursor += 8; }
  if (flags & 0x000002) { descriptionIndex = u32(data, cursor, end); cursor += 4; }
  if (flags & 0x000008) cursor = skip(data, cursor, 4, end);
  if (flags & 0x000010) { defaultSampleSize = u32(data, cursor, end); cursor += 4; }
  if (flags & 0x000020) { defaultSampleFlags = u32(data, cursor, end); cursor += 4; }
  if (cursor !== end) throw Error('MP4-tfhd ist abgeschnitten oder enthält nicht interpretierte Zusatzdaten.');
  if (flags & 0x010000) throw Error('MP4-tfhd duration-is-empty wird für einen vollständigen Export nicht unterstützt.');
  return {
    id,
    baseOffset,
    descriptionIndex,
    defaultSampleSize,
    defaultSampleFlags,
    defaultBaseIsMoof: Boolean(flags & 0x020000),
  };
}

function fragmentRun(
  data: Uint8Array,
  box: Box,
  defaultSampleSize: number,
  defaultSampleFlags: number,
  baseOffset: number,
  previousRunEnd: number | null,
  mdats: MdatRange[],
  claimed: ClaimedRange[]
): RunResult {
  const q = payload(box);
  const end = box.offset + box.size;
  const flags = fullFlags(data, box);
  const version = data[q];
  if ((version !== 0 && version !== 1) || (flags & ~0x000f05) !== 0 || ((flags & 0x000004) && (flags & 0x000400))) {
    throw Error('MP4-trun verwendet eine ungültige Version oder Flag-Kombination.');
  }
  const count = u32(data, q + 4, end);
  if (!count || count > MAX_SAMPLES) throw Error('MP4-Fragment-Sample-Anzahl ist leer oder überschreitet das Limit.');
  let cursor = q + 8;
  let dataOffset: number | null = null;
  if (flags & 0x000001) { dataOffset = i32(data, cursor, end); cursor += 4; }
  let firstSampleFlags = flags & 0x000004 ? u32(data, cursor, end) : defaultSampleFlags;
  if (flags & 0x000004) cursor += 4;
  const start = dataOffset !== null
    ? baseOffset + dataOffset
    : previousRunEnd ?? baseOffset;
  if (!Number.isSafeInteger(start) || start < 0) throw Error('MP4-Fragment besitzt einen ungültigen Datenstart.');

  let byteCount = 0;
  for (let index = 0; index < count; index++) {
    if (flags & 0x000100) cursor = skip(data, cursor, 4, end);
    const size = flags & 0x000200 ? u32(data, cursor, end) : defaultSampleSize;
    if (flags & 0x000200) cursor += 4;
    if (flags & 0x000400) {
      const sampleFlags = u32(data, cursor, end); cursor += 4;
      if (index === 0) firstSampleFlags = sampleFlags;
    }
    if (flags & 0x000800) cursor = skip(data, cursor, 4, end);
    if (!size) throw Error('MP4-Fragment-Sample ohne nachweisbare Größe.');
    byteCount += size;
    if (!Number.isSafeInteger(byteCount)) throw Error('MP4-Fragment-Sample-Größe überschreitet sichere Ganzzahlgrenzen.');
  }
  if (cursor !== end) throw Error('MP4-trun ist abgeschnitten oder enthält nicht interpretierte Zusatzdaten.');
  const runEnd = start + byteCount;
  if (!Number.isSafeInteger(runEnd) || (byteCount > 0 && !mdats.some((mdat) =>
    start >= mdat.start && runEnd <= mdat.end
  ))) throw Error('MP4-Fragment-Samples verweisen nicht vollständig auf eine zugehörige mdat-Nutzdatenbox.');
  if (byteCount > 0) claimed.push({ start, end: runEnd, label: 'fragment run' });
  return { count, bytes: byteCount, start, end: runEnd, firstSampleFlags };
}

async function inspectMp4TrackLayout(blob: Blob, signal: AbortSignal | undefined, allowRecorderOpus: boolean): Promise<Mp4TrackLayout> {
  throwIfVideoAborted(signal);
  if (blob.size > MAX_VIDEO_EXPORT_BYTES) throw Error('MP4 überschreitet das harte 220-MiB-Exportlimit.');
  let offset = 0;
  let hasFtyp = false;
  let moovBytes: Uint8Array | null = null;
  let moovHeaderSize = 8;
  let moovOffset = -1;
  let ftypOffset = -1;
  let fragmentMetadataBytes = 0;
  const moofs: Box[] = [];
  const mdats: MdatRange[] = [];
  const claimed: ClaimedRange[] = [];

  while (offset < blob.size) {
    throwIfVideoAborted(signal);
    const remaining = blob.size - offset;
    const header = await readVideoBlobRange(blob, offset, Math.min(blob.size, offset + 16), signal);
    const box = boxHeader(header, 0, remaining);
    if (box.type === 'ftyp') { if (hasFtyp) throw Error('MP4 enthält mehrere ftyp-Container.'); hasFtyp = true; ftypOffset = offset; }
    if (box.type === 'moov') {
      if (moovBytes) throw Error('MP4 enthält mehrere moov-Container.');
      if (box.size > MAX_META) throw Error('MP4-Metadaten zu groß.');
      moovHeaderSize = box.headerSize;
      moovOffset = offset;
      moovBytes = await readVideoBlobRange(blob, offset, offset + box.size, signal);
    }
    if (box.type === 'moof') {
      fragmentMetadataBytes += box.size;
      if (box.size > MAX_META || fragmentMetadataBytes > MAX_META) throw Error('MP4-Fragment-Metadaten überschreiten das 64-MiB-Gesamtlimit.');
      moofs.push({ ...box, offset });
    }
    if (box.type === 'mdat') mdats.push({ start: offset + box.headerSize, end: offset + box.size });
    offset += box.size;
  }
  throwIfVideoAborted(signal);
  if (!hasFtyp || !moovBytes || !mdats.length) throw Error('MP4 unvollständig: ftyp, moov oder mdat fehlen.');

  const moov = boxHeader(moovBytes, 0, moovBytes.length);
  if (moov.headerSize !== moovHeaderSize) throw Error('MP4-moov Header inkonsistent.');
  if (['sinf', 'schm', 'tenc', 'encv', 'enca'].some((fourcc) => containsFourcc(moovBytes!, fourcc))) {
    throw Error('MP4 enthält verschlüsselte Sample-Beschreibungs- oder Protection-Metadaten, die ZERO nicht sicher abbildet.');
  }
  // Establish all track identities before inspecting codecs or samples so
  // the primary-track remuxer cannot silently discard competing tracks.
  const declarations: Array<{ id: number; kind: 'vide' | 'soun'; minf: Box; stbl: Box }> = [];
  const ids = new Set<number>();
  for (const trak of children(moovBytes, moov).filter((box) => box.type === 'trak')) {
    throwIfVideoAborted(signal);
    const parts = children(moovBytes, trak);
    const headers = parts.filter((box) => box.type === 'tkhd');
    const media = parts.filter((box) => box.type === 'mdia');
    if (headers.length !== 1 || media.length !== 1) throw Error('MP4-trak benötigt genau eine tkhd- und mdia-Box.');
    const id = trackId(moovBytes, headers[0]);
    if (!id || ids.has(id)) throw Error('MP4 enthält ungültige oder doppelte Track-IDs.');
    ids.add(id);
    const mediaParts = children(moovBytes, media[0]);
    const handlers = mediaParts.filter((box) => box.type === 'hdlr');
    if (handlers.length !== 1) throw Error('MP4-mdia benötigt genau eine hdlr-Box.');
    const kind = handler(moovBytes, handlers[0]);
    if (kind !== 'vide' && kind !== 'soun') continue;
    const minfs = mediaParts.filter((box) => box.type === 'minf');
    if (minfs.length !== 1) throw Error('MP4-Track benötigt genau eine minf-Box.');
    const stbls = children(moovBytes, minfs[0]).filter((box) => box.type === 'stbl');
    if (stbls.length !== 1) throw Error('MP4-Track benötigt genau eine Sample-Tabelle (stbl).');
    declarations.push({ id, kind, minf: minfs[0], stbl: stbls[0] });
  }
  if (declarations.filter(track => track.kind === 'vide').length > 1 ||
      declarations.filter(track => track.kind === 'soun').length > 1) {
    throw Error('MP4 darf höchstens eine Videospur und eine Audiospur enthalten.');
  }
  const tracks: Track[] = [];
  for (const { id, kind, minf, stbl } of declarations) {
    throwIfVideoAborted(signal);
    const description = sampleDescription(moovBytes, stbl, minf, kind, allowRecorderOpus);
    const samples = classicSamples(moovBytes, stbl, description, mdats, claimed);
    tracks.push({
      id,
      kind,
      sampleCount: samples.count,
      sampleBytes: samples.bytes,
      sampleDescriptionCount: description.count,
      codec: description.codec,
      firstSampleSync: samples.count ? samples.firstSampleSync : null,
    });
  }

  const defaults = trexDefaults(moovBytes, moov);
  for (const id of defaults.keys()) if (!tracks.some((track) => track.id === id)) throw Error('MP4-trex verweist auf einen unbekannten Track.');
  if (moofs.length) {
    if (ftypOffset < 0 || ftypOffset >= moovOffset || moovOffset >= moofs[0].offset) throw Error('Fragmentiertes MP4 benötigt ftyp und moov-Initialisierung vor dem ersten moof.');
    const mvexBoxes = children(moovBytes, moov).filter((box) => box.type === 'mvex');
    if (mvexBoxes.length !== 1) throw Error('Fragmentiertes MP4 benötigt genau einen mvex-Initialisierungscontainer.');
    for (const track of tracks) if (!defaults.has(track.id)) throw Error('Fragmentiertes MP4 benötigt einen trex-Default für jeden Audio-/Video-Track.');
    for (let moofIndex = 0; moofIndex < moofs.length; moofIndex++) {
    throwIfVideoAborted(signal);
    const moof = moofs[moofIndex];
    const nextMoofOffset = moofs[moofIndex + 1]?.offset ?? blob.size;
    const fragmentMdats = mdats.filter((mdat) => mdat.start >= moof.offset + moof.size && mdat.start < nextMoofOffset);
    if (!fragmentMdats.length) throw Error('MP4-moof besitzt vor dem nächsten Fragment keine zugehörige mdat-Box.');
    const fragmentBytes = await readVideoBlobRange(blob, moof.offset, moof.offset + moof.size, signal);
    if (['senc', 'saiz', 'saio'].some((fourcc) => containsFourcc(fragmentBytes, fourcc))) {
      throw Error('MP4-Fragment enthält nicht unterstützte verschlüsselte/auxiliary Sample-Daten-Metadaten.');
    }
    const localMoof = boxHeader(fragmentBytes, 0, fragmentBytes.length);
    let previousTrafDataEnd: number | null = null;
    const seenTrackIds = new Set<number>();
    const trafs = children(fragmentBytes, localMoof).filter((box) => box.type === 'traf');
    if (!trafs.length) throw Error('MP4-moof enthält keine Track-Fragmente.');
    for (let trafIndex = 0; trafIndex < trafs.length; trafIndex++) {
      const traf = trafs[trafIndex];
      const parts = children(fragmentBytes, traf);
      const tfhds = parts.filter((box) => box.type === 'tfhd');
      if (tfhds.length !== 1) throw Error('MP4-traf benötigt genau einen tfhd-Header.');
      const info = tfhdInfo(fragmentBytes, tfhds[0]);
      if (seenTrackIds.has(info.id)) throw Error('MP4-moof enthält mehrere traf-Container für dieselbe Track-ID.');
      seenTrackIds.add(info.id);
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
      const defaultFlags = info.defaultSampleFlags ?? trex?.sampleFlags ?? 0;
      let previousRunEnd: number | null = null;
      let trafDataEnd: number | null = null;
      for (const trun of parts.filter((box) => box.type === 'trun')) {
        const run = fragmentRun(fragmentBytes, trun, defaultSize, defaultFlags, baseOffset, previousRunEnd, fragmentMdats, claimed);
        previousRunEnd = run.end;
        trafDataEnd = run.end;
        if (track.sampleCount === 0) track.firstSampleSync = (run.firstSampleFlags & 0x00010000) === 0;
        track.sampleCount += run.count;
        track.sampleBytes += run.bytes;
        if (!Number.isSafeInteger(track.sampleCount) || !Number.isSafeInteger(track.sampleBytes)) {
          throw Error('MP4-Fragment-Sample-Summen überschreiten sichere Ganzzahlgrenzen.');
        }
      }
      if (trafDataEnd !== null) previousTrafDataEnd = trafDataEnd;
    }
    }
  }

  throwIfVideoAborted(signal);
  claimed.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < claimed.length; index++) {
    if (claimed[index].start < claimed[index - 1].end) {
      throw Error(`MP4-Sample-Datenbereiche überlappen sich (${claimed[index - 1].label}/${claimed[index].label}).`);
    }
  }

  for (const track of tracks) {
    if (track.kind === 'vide' && track.sampleCount > 0 && track.firstSampleSync !== true) {
      throw Error('MP4-Videospur beginnt nicht mit einem nachweisbaren Sync-/Keyframe-Sample.');
    }
  }
  throwIfVideoAborted(signal);
  const audio = tracks.filter((track) => track.kind === 'soun');
  const video = tracks.filter((track) => track.kind === 'vide');
  const audioSampleCount = audio.reduce((sum, track) => sum + track.sampleCount, 0);
  const videoSampleCount = video.reduce((sum, track) => sum + track.sampleCount, 0);
  const audioSampleBytes = audio.reduce((sum, track) => sum + track.sampleBytes, 0);
  const videoSampleBytes = video.reduce((sum, track) => sum + track.sampleBytes, 0);
  return { tracks: {
    hasVideoTrack: video.length > 0,
    hasAudioTrack: audio.length > 0,
    hasVideoSamples: videoSampleCount > 0 && videoSampleBytes > 0,
    hasAudioSamples: audioSampleCount > 0 && audioSampleBytes > 0,
    videoSampleCount,
    audioSampleCount,
    videoSampleBytes,
    audioSampleBytes,
  }, audioCodec: audio[0]?.codec ?? null };
}

/** Finished and archived MP4s always require AVC/AAC-LC, never Opus. */
export async function inspectMp4Tracks(blob: Blob, signal?: AbortSignal): Promise<Mp4TrackPresence> {
  return (await inspectMp4TrackLayout(blob, signal, false)).tracks;
}

/** Resolve the recorder's actual audio format before loading the local AAC
 * encoder. A valid native H.264/AAC file is returned byte-for-byte unchanged.
 * Only a fully mapped, explicitly configured Opus input dispatches the
 * existing conversion. The output must pass the strict AAC-LC inspection
 * and still requires the caller's timeline and browser decoder gates.
 */
export async function ensureRecordedMp4Aac(
  blob: Blob, signal: AbortSignal,
  convertOpus: (source: Blob, signal: AbortSignal) => Promise<Blob>,
): Promise<{ blob: Blob; tracks: Mp4TrackPresence }> {
  const layout = await inspectMp4TrackLayout(blob, signal, true);
  const assertComplete = (tracks: Mp4TrackPresence) => {
    if (!tracks.hasVideoSamples || !tracks.hasAudioSamples) {
      throw Error('MP4-Aufnahme enthält keine vollständige Video- und Audiospur.');
    }
  };
  throwIfVideoAborted(signal);
  assertComplete(layout.tracks);
  if (layout.audioCodec !== 'Opus') return { blob, tracks: layout.tracks };
  blob = await convertOpus(blob, signal);
  throwIfVideoAborted(signal);
  const tracks = await inspectMp4Tracks(blob, signal);
  assertComplete(tracks);
  throwIfVideoAborted(signal);
  return { blob, tracks };
}
