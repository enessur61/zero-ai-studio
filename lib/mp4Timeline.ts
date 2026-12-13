import { MAX_VIDEO_EXPORT_BYTES, readVideoBlobRange, throwIfVideoAborted } from './videoValidation.ts';
export interface Mp4TimelineTrack {
  id: number;
  kind: 'vide' | 'soun';
  timescale: number;
  sampleCount: number;
  /** Sum of decode-time sample durations in the media timescale. */
  durationTicks: number;
  /** Duration on the edited presentation timeline (or PTS span without edits). */
  durationSec: number;
  presentationStartSec: number;
  presentationEndSec: number;
  codec: string | null;
  /** Explicitly signalled AAC priming removed by an edit list; null when unknown. */
  primingSec: number | null;
  /** Explicitly signalled tail padding removed by an edit list; null when unknown. */
  paddingSec: number | null;
  primingMetadata: 'edit-list' | 'not-signalled' | 'not-applicable';
  minCompositionOffsetTicks: number;
  maxCompositionOffsetTicks: number;
}
export interface Mp4TimelineReport {
  movieDurationSec: number | null;
  video: Mp4TimelineTrack;
  audio: Mp4TimelineTrack | null;
  avDurationDeltaSec: number | null;
  avStartDeltaSec: number | null;
  avEndDeltaSec: number | null;
}
type Box = { type: string; offset: number; size: number; header: number };
type Interval = { start: number; end: number };
type Edit = { duration: number; mediaTime: number };
type InternalTrack = {
  id: number; kind: 'vide' | 'soun'; scale: number; mdhdDuration: number; tkhdDuration: number;
  codec: string | null; sampleCount: number; decodeStart: number; decodeEnd: number; intervals: Interval[];
  minOffset: number; maxOffset: number; edits: Edit[] | null;
};
const MAX_META = 64 * 1024 * 1024;
const MAX_TRACK_SAMPLES = 250_000;
const MAX_TOTAL_SAMPLES = 500_000;
const MAX_EDITS = 1000;
const MAX_RECORDER_LEAD_IN_SEC = 0.25;
const u32 = (d: Uint8Array, o: number, e: number): number => {
  if (o < 0 || o + 4 > e) throw Error('MP4-Zeitfeld abgeschnitten.');
  return new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(o);
};
const i32 = (d: Uint8Array, o: number, e: number): number => {
  if (o < 0 || o + 4 > e) throw Error('MP4-Zeitoffset abgeschnitten.');
  return new DataView(d.buffer, d.byteOffset, d.byteLength).getInt32(o);
};
const u64 = (d: Uint8Array, o: number, e: number): number => {
  if (o < 0 || o + 8 > e) throw Error('MP4-64-Bit-Zeitfeld abgeschnitten.');
  const n = new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(o);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('MP4-Zeitwert überschreitet sichere Ganzzahlgrenzen.');
  return Number(n);
};
const i64 = (d: Uint8Array, o: number, e: number): number => {
  if (o < 0 || o + 8 > e) throw Error('MP4-64-Bit-Zeitoffset abgeschnitten.');
  const n = new DataView(d.buffer, d.byteOffset, d.byteLength).getBigInt64(o);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) throw Error('MP4-Zeitoffset überschreitet sichere Ganzzahlgrenzen.');
  return Number(n);
};
function containsAscii(data: Uint8Array, value: string): boolean {
  const bytes = Array.from(value, char => char.charCodeAt(0));
  for (let i = 0; i <= data.length - bytes.length; i++) {
    let match = true;
    for (let j = 0; j < bytes.length; j++) if (data[i + j] !== bytes[j]) { match = false; break; }
    if (match) return true;
  }
  return false;
}
function parseBoxes(d: Uint8Array, start: number, end: number): Box[] {
  const result: Box[] = [];
  let offset = start;
  while (offset < end) {
    if (offset + 8 > end) throw Error('MP4-Zeitbox-Header abgeschnitten.');
    const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const size32 = view.getUint32(offset);
    const type = String.fromCharCode(d[offset + 4], d[offset + 5], d[offset + 6], d[offset + 7]);
    let size = size32, header = 8;
    if (size32 === 1) {
      if (offset + 16 > end) throw Error('MP4-Zeitbox-Header 64-Bit abgeschnitten.');
      const extended = view.getBigUint64(offset + 8);
      if (extended > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('MP4-Zeitbox zu groß.');
      size = Number(extended); header = 16;
    } else if (size32 === 0) size = end - offset;
    if (size < header || offset + size > end) throw Error('MP4-Zeitbox besitzt ungültige Größe.');
    result.push({ type, offset, size, header });
    offset += size;
  }
  return result;
}
const kids = (d: Uint8Array, b: Box): Box[] => parseBoxes(d, b.offset + b.header, b.offset + b.size);
const payload = (b: Box): number => b.offset + b.header;
function fullBox(d: Uint8Array, b: Box) {
  const q = payload(b), end = b.offset + b.size;
  if (q + 4 > end) throw Error('MP4-FullBox-Header fehlt.');
  const v = d[q];
  if (v !== 0 && v !== 1) throw Error('MP4-Zeitbox-Version nicht unterstützt.');
  return { q, v, flags: (d[q + 1] << 16) | (d[q + 2] << 8) | d[q + 3], end };
}
function headerTimes(d: Uint8Array, b: Box, kind: 'mvhd' | 'tkhd' | 'mdhd') {
  const z = fullBox(d, b), v = z.v, q = z.q;
  if (kind === 'mvhd') {
    if (z.flags !== 0) throw Error('MP4-mvhd enthält nicht unterstützte Flags.');
    const scale = u32(d, q + (v ? 20 : 12), z.end);
    const duration = v ? u64(d, q + 24, z.end) : u32(d, q + 16, z.end);
    if (!scale) throw Error('MP4-mvhd-Timescale ist null.');
    return { scale, duration, id: 0 };
  }
  if (kind === 'tkhd') return { scale: 0, id: u32(d, q + (v ? 20 : 12), z.end), duration: v ? u64(d, q + 28, z.end) : u32(d, q + 20, z.end) };
  if (z.flags !== 0) throw Error('MP4-mdhd enthält nicht unterstützte Flags.');
  const scale = u32(d, q + (v ? 20 : 12), z.end);
  const duration = v ? u64(d, q + 24, z.end) : u32(d, q + 16, z.end);
  if (!scale) throw Error('MP4-mdhd-Timescale ist null.');
  return { scale, duration, id: 0 };
}
function handlerKind(d: Uint8Array, b: Box): string {
  const q = payload(b);
  if (q + 12 > b.offset + b.size) throw Error('MP4-hdlr abgeschnitten.');
  return String.fromCharCode(d[q + 8], d[q + 9], d[q + 10], d[q + 11]);
}
function sampleCodec(d: Uint8Array, stbl: Box): string | null {
  const tables = kids(d, stbl).filter(x => x.type === 'stsd');
  if (tables.length !== 1) throw Error('MP4-Track benötigt genau eine stsd-Tabelle.');
  const z = fullBox(d, tables[0]);
  if (z.v !== 0 || z.flags !== 0) throw Error('MP4-stsd-Version oder -Flags werden nicht unterstützt.');
  const count = u32(d, z.q + 4, z.end);
  if (count !== 1) throw Error('MP4-stsd enthält mehrere oder keine Sample-Beschreibungen; dynamische Codec-Wechsel werden nicht interpretiert.');
  const entries = parseBoxes(d, z.q + 8, z.end);
  if (entries.length !== count) throw Error('MP4-stsd-Eintragsanzahl stimmt nicht.');
  return entries[0]?.type ?? null;
}
function sampleCountFromSizes(d: Uint8Array, stbl: Box): number {
  const tables = kids(d, stbl).filter(x => x.type === 'stsz' || x.type === 'stz2');
  if (tables.length > 1) throw Error('MP4 enthält mehrdeutige Sample-Größentabellen.');
  if (!tables.length) return 0;
  const b = tables[0], q = payload(b), end = b.offset + b.size;
  const count = u32(d, q + 8, end);
  if (count > MAX_TRACK_SAMPLES) throw Error('MP4-Track überschreitet das sichere 250.000-Sample-Zeitachsenlimit.');
  if (b.type === 'stsz') {
    const constant = u32(d, q + 4, end);
    if (!constant && q + 12 + count * 4 > end) throw Error('MP4-stsz abgeschnitten.');
  } else {
    const field = d[q + 7];
    if (![4, 8, 16].includes(field)) throw Error('MP4-stz2-Bitbreite ungültig.');
    const bytes = field === 4 ? Math.ceil(count / 2) : count * (field / 8);
    if (q + 12 + bytes > end) throw Error('MP4-stz2 abgeschnitten.');
  }
  return count;
}
type Run = { count: number; value: number };
function parseRuns(d: Uint8Array, stbl: Box, type: 'stts' | 'ctts', expected: number): Run[] {
  const found = kids(d, stbl).filter(x => x.type === type);
  if (type === 'stts' && found.length !== 1) throw Error('MP4-Track benötigt genau eine stts-Tabelle.');
  if (type === 'ctts' && found.length > 1) throw Error('MP4 enthält mehrere ctts-Tabellen.');
  if (!found.length) return [];
  const b = found[0], z = fullBox(d, b);
  if ((type === 'stts' && z.v !== 0) || z.flags !== 0) throw Error('MP4-stts/ctts-Version oder -Flags werden nicht unterstützt.');
  const count = u32(d, z.q + 4, z.end);
  if (count > MAX_TRACK_SAMPLES || z.q + 8 + count * 8 !== z.end) throw Error('MP4-' + type + ' abgeschnitten oder ungültig.');
  const runs: Run[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const n = u32(d, z.q + 8 + i * 8, z.end);
    const value = type === 'stts' ? u32(d, z.q + 12 + i * 8, z.end) : z.v === 0 ? u32(d, z.q + 12 + i * 8, z.end) : i32(d, z.q + 12 + i * 8, z.end);
    if (!n || (type === 'stts' && !value)) throw Error('MP4-' + type + ' enthält einen ungültigen Run.');
    total += n;
    if (!Number.isSafeInteger(total) || total > MAX_TRACK_SAMPLES) throw Error('MP4-' + type + '-Sample-Summe überschreitet das sichere Limit.');
    runs.push({ count: n, value });
  }
  if (total !== expected) throw Error('MP4-' + type + '-Sample-Anzahl stimmt nicht mit stsz/stz2 überein.');
  return runs;
}
function appendInterval(track: InternalTrack, dts: number, duration: number, offset: number) {
  if (!Number.isSafeInteger(dts) || !Number.isSafeInteger(duration) || !Number.isSafeInteger(offset)) throw Error('MP4-DTS/PTS überschreitet sichere Ganzzahlgrenzen.');
  const pts = dts + offset, end = pts + duration, decodeEnd = dts + duration;
  if (!Number.isSafeInteger(pts) || !Number.isSafeInteger(end) || !Number.isSafeInteger(decodeEnd) || duration <= 0) throw Error('MP4-Sample-Zeitintervall ist ungültig.');
  if (track.sampleCount >= MAX_TRACK_SAMPLES) throw Error('MP4-Track überschreitet das sichere 250.000-Sample-Zeitachsenlimit.');
  if (!track.sampleCount) track.decodeStart = dts;
  track.intervals.push({ start: pts, end });
  track.sampleCount++;
  track.minOffset = Math.min(track.minOffset, offset);
  track.maxOffset = Math.max(track.maxOffset, offset);
  track.decodeEnd = decodeEnd;
}
function parseClassicSamples(d: Uint8Array, track: InternalTrack, stbl: Box, count: number) {
  if (!count) return;
  const times = parseRuns(d, stbl, 'stts', count);
  const offsets = parseRuns(d, stbl, 'ctts', count);
  let ti = 0, oi = 0, tr = times[0], or = offsets[0], dts = 0, remaining = count;
  while (remaining > 0) {
    if (!tr) throw Error('MP4-stts endet vor dem letzten Sample.');
    const take = Math.min(tr.count, or ? or.count : remaining);
    for (let i = 0; i < take; i++) appendInterval(track, dts, tr.value, or?.value ?? 0), dts += tr.value;
    tr.count -= take; if (!tr.count) tr = times[++ti];
    if (or) { or.count -= take; if (!or.count) or = offsets[++oi]; }
    remaining -= take;
  }
  if (tr || or) throw Error('MP4-stts/ctts enthält nicht verwendete Samples.');
}
function parseEdits(d: Uint8Array, trak: Box): Edit[] | null {
  const containers = kids(d, trak).filter(x => x.type === 'edts');
  if (containers.length > 1) throw Error('MP4 enthält mehrere edts-Container.');
  if (!containers.length) return null;
  const lists = kids(d, containers[0]).filter(x => x.type === 'elst');
  if (lists.length !== 1) throw Error('MP4-edts benötigt genau eine elst-Tabelle.');
  const b = lists[0], z = fullBox(d, b);
  if (z.flags !== 0) throw Error('MP4-elst enthält nicht unterstützte Flags.');
  const count = u32(d, z.q + 4, z.end), stride = z.v ? 20 : 12;
  if (!count || count > MAX_EDITS || z.q + 8 + count * stride !== z.end) throw Error('MP4-elst abgeschnitten oder ungültig.');
  const edits: Edit[] = [];
  for (let i = 0; i < count; i++) {
    const at = z.q + 8 + i * stride;
    const duration = z.v ? u64(d, at, z.end) : u32(d, at, z.end);
    const mediaTime = z.v ? i64(d, at + 8, z.end) : i32(d, at + 4, z.end);
    const rateAt = at + (z.v ? 16 : 8);
    const rateInt = new DataView(d.buffer, d.byteOffset, d.byteLength).getInt16(rateAt);
    const rateFrac = new DataView(d.buffer, d.byteOffset, d.byteLength).getInt16(rateAt + 2);
    if (!duration || (mediaTime < -1) || rateInt !== 1 || rateFrac !== 0) throw Error('MP4-elst enthält eine nicht unterstützte Rate, Dauer oder media_time.');
    edits.push({ duration, mediaTime });
  }
  return edits;
}
function parseTrex(d: Uint8Array, moov: Box): Map<number, number> {
  const result = new Map<number, number>();
  const containers = kids(d, moov).filter(x => x.type === 'mvex');
  if (containers.length > 1) throw Error('MP4 enthält mehrere mvex-Container.');
  if (!containers.length) return result;
  for (const b of kids(d, containers[0]).filter(x => x.type === 'trex')) {
    const z = fullBox(d, b);
    if (z.v !== 0 || z.flags !== 0 || z.q + 24 !== z.end) throw Error('MP4-trex-Version oder -Länge ungültig.');
    const q = payload(b), id = u32(d, q + 4, b.offset + b.size);
    if (u32(d, q + 8, b.offset + b.size) !== 1) throw Error('MP4-trex verweist auf eine nicht unterstützte Sample-Beschreibung.');
    if (result.has(id)) throw Error('MP4-trex Track doppelt.');
    result.set(id, u32(d, q + 12, b.offset + b.size));
  }
  return result;
}
function hasChromiumFragmentHeader(track: InternalTrack) {
  return track.kind === 'vide' && track.scale === 30_000 &&
    (track.codec === 'avc1' || track.codec === 'avc3') &&
    track.mdhdDuration > 0 && track.mdhdDuration === track.tkhdDuration;
}

function parseFragments(d: Uint8Array, moof: Box, tracks: Map<number, InternalTrack>, defaults: Map<number, number>, allowRecorderLeadIn: boolean) {
  const seen = new Set<number>();
  for (const traf of kids(d, moof).filter(x => x.type === 'traf')) {
    const parts = kids(d, traf), headers = parts.filter(x => x.type === 'tfhd');
    if (headers.length !== 1) throw Error('MP4-traf benötigt genau einen tfhd.');
    const header = headers[0], hz = fullBox(d, header);
    if (hz.v !== 0) throw Error('MP4-tfhd-Version wird nicht unterstützt.');
    const id = u32(d, hz.q + 4, hz.end), track = tracks.get(id);
    if (!track) continue;
    if (seen.has(id)) throw Error('MP4-moof enthält denselben Track mehrfach.');
    seen.add(id);
    let at = hz.q + 8;
    if (hz.flags & ~(0x000001 | 0x000002 | 0x000008 | 0x000010 | 0x000020 | 0x010000 | 0x020000)) throw Error('MP4-tfhd enthält nicht unterstützte Flags.');
    if (hz.flags & 0x010000) throw Error('MP4-tfhd markiert einen leeren Track-Fragment trotz vorhandener Samples.');
    
    if (hz.flags & 0x000001) at += 8;
    if (hz.flags & 0x000002) {
      if (u32(d, at, hz.end) !== 1) throw Error('MP4-tfhd wechselt auf eine nicht unterstützte Sample-Beschreibung.');
      at += 4;
    }
    let defaultDuration = defaults.get(id) ?? 0;
    if (hz.flags & 0x000008) { defaultDuration = u32(d, at, hz.end); at += 4; }
    if (hz.flags & 0x000010) at += 4;
    if (hz.flags & 0x000020) at += 4;
    if (at !== hz.end) throw Error('MP4-tfhd enthält abgeschnittene oder nicht interpretierte Felder.');
    const tfdt = parts.filter(x => x.type === 'tfdt');
    if (tfdt.length !== 1) throw Error('MP4-fragmentierter Track benötigt genau einen tfdt.');
    const tz = fullBox(d, tfdt[0]);
    if (tz.flags !== 0) throw Error('MP4-tfdt enthält nicht unterstützte Flags.');
    const base = tz.v ? u64(d, tz.q + 4, tz.end) : u32(d, tz.q + 4, tz.end);
    if (tz.q + (tz.v ? 12 : 8) !== tz.end) throw Error('MP4-tfdt besitzt unerwartete Zusatzdaten.');
    // MediaRecorder may start its audio and canvas clocks a few milliseconds apart.
    // Both native MP4 and local AAC remux can preserve that offset. The
    // presentation timeline and inter-fragment continuity checks still apply.
    const shortRecorderLeadIn = !track.sampleCount && allowRecorderLeadIn && base / track.scale <= MAX_RECORDER_LEAD_IN_SEC;
    if (base !== track.decodeEnd && !shortRecorderLeadIn) {
      if (!track.sampleCount) {
        const trackName = track.kind === 'soun' ? 'Audio' : 'Video';
        const delayMs = (base / track.scale * 1000).toFixed(1);
        const limitMs = allowRecorderLeadIn ? MAX_RECORDER_LEAD_IN_SEC * 1000 : 0;
        throw Error(`MP4-fragmentierte Decode-Zeitachse beginnt nicht bei null. ${trackName} startet bei ${delayMs} ms (zulässig: ${limitMs} ms).`);
      }
      const previous = track.intervals.at(-1);
      const gap = base - track.decodeEnd;
      // Chromium's 30 kHz AVC muxer estimates the terminal sample at 33.3 ms.
      // Use the next actual frame timestamp for this one sample, with the
      // same 250 ms ceiling used for the overall presentation boundaries.
      if (!hasChromiumFragmentHeader(track) || !previous ||
          previous.end !== track.decodeEnd || previous.end - previous.start !== 999 ||
          track.minOffset !== 0 || track.maxOffset !== 0 ||
          base <= previous.start || Math.abs(gap) > track.scale / 4) {
        throw Error('MP4-fragmentierte Decode-Zeitachse enthält eine Lücke oder Überlappung (' +
          (gap / track.scale * 1000).toFixed(1) + ' ms bei ' + (base / track.scale).toFixed(2) + ' s).');
      }
      previous.end = base;
    }
    let cursor = base, samplesInFragment = 0;
    const runs = parts.filter(x => x.type === 'trun');
    if (!runs.length) throw Error('MP4-fragmentierter Track besitzt keine trun-Samples.');
    for (const run of runs) {
      const rz = fullBox(d, run);
      if ((rz.flags & 0x000004) && (rz.flags & 0x000400)) throw Error('MP4-trun kombiniert first_sample_flags und sample_flags unzulässig.');
      if (rz.flags & ~0x000f05) throw Error('MP4-trun enthält nicht unterstützte Flags.');
      const count = u32(d, rz.q + 4, rz.end);
      if (!count || count > MAX_TRACK_SAMPLES) throw Error('MP4-trun Sample-Anzahl ungültig.');
      let pos = rz.q + 8;
      if (rz.flags & 0x000001) pos += 4;
      if (rz.flags & 0x000004) pos += 4;
      for (let i = 0; i < count; i++) {
        let duration = defaultDuration;
        if (rz.flags & 0x000100) { duration = u32(d, pos, rz.end); pos += 4; }
        if (rz.flags & 0x000200) pos += 4;
        if (rz.flags & 0x000400) pos += 4;
        let offset = 0;
        if (rz.flags & 0x000800) {
          offset = rz.v === 0 ? u32(d, pos, rz.end) : i32(d, pos, rz.end);
          pos += 4;
        }
        if (!duration) throw Error('MP4-Fragment-Sample besitzt keine nachweisbare Dauer.');
        appendInterval(track, cursor, duration, offset);
        cursor += duration;
        samplesInFragment++;
      }
      if (pos !== rz.end) throw Error('MP4-trun enthält abgeschnittene oder nicht interpretierte Sample-Felder.');
    }
    if (!samplesInFragment || !Number.isSafeInteger(cursor)) throw Error('MP4-Fragment-Zeitachse ist leer oder unsicher.');
  }
}
function sortedIntervals(track: InternalTrack, requireContinuous = true): Interval[] {
  const intervals = track.intervals.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  if (!intervals.length) throw Error('MP4-Track enthält keine zeitlich nachweisbaren Samples.');
  const tolerance = Math.max(1, track.scale * 0.001);
  if (requireContinuous) for (let i = 1; i < intervals.length; i++) {
    const delta = intervals[i].start - intervals[i - 1].end;
    if (delta > tolerance) throw Error('MP4-PTS-Zeitachse enthält eine Lücke.');
    if (delta < -tolerance) throw Error('MP4-PTS-Zeitachse enthält überlappende Sample-Intervalle.');
  }
  return intervals;
}
function presentation(track: InternalTrack, movieScale: number): {
  durationSec: number; startSec: number; endSec: number; primingSec: number | null; paddingSec: number | null; editDurationTicks: number | null;
} {
  const intervals = sortedIntervals(track, !track.edits);
  const rawStart = intervals[0].start, rawEnd = intervals[intervals.length - 1].end;
  const tolerance = Math.max(1, track.scale * 0.001);
  if (!track.edits) {
    if (rawStart < -Math.max(tolerance, track.scale * 0.25)) throw Error('MP4-PTS beginnt vor der Movie-Zeitachse und besitzt keine passende elst-Korrektur.');
    return {
      durationSec: (rawEnd - rawStart) / track.scale,
      startSec: rawStart / track.scale,
      endSec: rawEnd / track.scale,
      primingSec: null,
      paddingSec: null,
      editDurationTicks: null,
    };
  }
  let movieCursor = 0, firstMediaStart: number | null = null, lastMediaEnd: number | null = null;
  let firstMediaTime: number | null = null, lastMediaLimit: number | null = null;
  for (const edit of track.edits) {
    if (edit.mediaTime === -1) { movieCursor += edit.duration; if (!Number.isSafeInteger(movieCursor)) throw Error('MP4-elst-Movie-Dauer überschreitet sichere Ganzzahlgrenzen.'); continue; }
    const mediaStart = edit.mediaTime;
    const mediaEnd = mediaStart + edit.duration * track.scale / movieScale;
    if (!Number.isFinite(mediaEnd) || mediaEnd > Number.MAX_SAFE_INTEGER || mediaStart < rawStart - tolerance || mediaEnd > rawEnd + tolerance) {
      throw Error('MP4-elst verweist außerhalb der nachweisbaren PTS-Sample-Zeitachse.');
    }
    let covered = mediaStart;
    let firstClip: number | null = null;
    let lastClip: number | null = null;
    for (const sample of intervals) {
      if (sample.end <= mediaStart || sample.start >= mediaEnd) continue;
      const from = Math.max(sample.start, mediaStart), to = Math.min(sample.end, mediaEnd);
      if (to <= from) continue;
      if (from > covered + tolerance) throw Error('MP4-elst-Media-Time enthält eine nicht abgedeckte PTS-Lücke.');
      if (from < covered - tolerance) throw Error('MP4-elst-Media-Time enthält überlappende PTS-Samples.');
      if (firstClip === null) firstClip = from;
      lastClip = to;
      covered = to;
    }
    if (firstClip === null || lastClip === null || covered < mediaEnd - tolerance) throw Error('MP4-elst endet vor dem letzten vollständig nachweisbaren Präsentationssample.');
    if (firstMediaStart === null) { firstMediaStart = movieCursor / movieScale + (firstClip - mediaStart) / track.scale; firstMediaTime = mediaStart; }
    lastMediaEnd = movieCursor / movieScale + (lastClip - mediaStart) / track.scale;
    lastMediaLimit = mediaEnd;
    movieCursor += edit.duration;
    if (!Number.isSafeInteger(movieCursor)) throw Error('MP4-elst-Movie-Dauer überschreitet sichere Ganzzahlgrenzen.');
  }
  if (firstMediaStart === null || lastMediaEnd === null) throw Error('MP4-elst enthält keine präsentierbaren Media-Segmente.');
  const priming = Math.max(0, (firstMediaTime! - rawStart) / track.scale);
  const padding = Math.max(0, (rawEnd - lastMediaLimit!) / track.scale);
  return {
    durationSec: movieCursor / movieScale,
    startSec: firstMediaStart,
    endSec: lastMediaEnd,
    primingSec: track.kind === 'soun' && track.codec === 'mp4a' ? priming : null,
    paddingSec: track.kind === 'soun' && track.codec === 'mp4a' ? padding : null,
    editDurationTicks: movieCursor,
  };
}
export async function inspectMp4Timeline(blob: Blob, signal?: AbortSignal, { allowRecorderLeadIn = false } = {}): Promise<Mp4TimelineReport> {
  throwIfVideoAborted(signal);
  if (blob.size > MAX_VIDEO_EXPORT_BYTES) throw Error('MP4-Zeitachse überschreitet das harte 220-MiB-Exportlimit.');
  let offset = 0, moovBytes: Uint8Array | null = null, metadataBytes = 0, waitingForMdat = false;
  const moofs: Uint8Array[] = [];
  while (offset < blob.size) {
    throwIfVideoAborted(signal);
    const header = await readVideoBlobRange(blob, offset, Math.min(blob.size, offset + 16), signal);
    if (header.length < 8) throw Error('MP4-Zeitbox am Dateiende abgeschnitten.');
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const size32 = view.getUint32(0), type = String.fromCharCode(...header.slice(4, 8));
    if (size32 === 1 && header.length < 16) throw Error('MP4-Extended-Header am Dateiende abgeschnitten.');
    const extendedSize = size32 === 1 ? view.getBigUint64(8) : BigInt(0);
    if (size32 === 1 && extendedSize > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('MP4-Zeitbox überschreitet sichere Größenlimits.');
    const size = size32 === 1 ? Number(extendedSize) : size32 === 0 ? blob.size - offset : size32;
    const headerSize = size32 === 1 ? 16 : 8;
    if (!Number.isSafeInteger(size) || size < headerSize || offset + size > blob.size) throw Error('MP4-Zeitbox besitzt ungültige Grenzen.');
    if (waitingForMdat && type === 'moof') throw Error('MP4-Fragment besitzt vor dem nächsten moof kein mdat.');
    if (type === 'mdat' && waitingForMdat) waitingForMdat = false;
    if (type === 'moov') {
      if (moovBytes || size > MAX_META) throw Error('MP4-moov fehlt, ist doppelt oder zu groß.');
      metadataBytes += size;
      moovBytes = await readVideoBlobRange(blob, offset, offset + size, signal);
    }
    if (type === 'moof') {
      waitingForMdat = true;
      metadataBytes += size;
      if (metadataBytes > MAX_META) throw Error('MP4-Zeitmetadaten überschreiten das 64-MiB-Limit.');
      moofs.push(await readVideoBlobRange(blob, offset, offset + size, signal));
    }
    if (metadataBytes > MAX_META) throw Error('MP4-Zeitmetadaten überschreiten das 64-MiB-Limit.');
    offset += size;
  }
  throwIfVideoAborted(signal);
  if (waitingForMdat) throw Error('MP4-letztes Fragment besitzt kein abschließendes mdat.');
  if (!moovBytes) throw Error('MP4-moov fehlt.');
  const roots = parseBoxes(moovBytes, 0, moovBytes.length);
  if (roots.length !== 1 || roots[0].type !== 'moov') throw Error('MP4-moov-Struktur ist ungültig.');
  const root = roots[0], top = kids(moovBytes, root), movieHeaders = top.filter(x => x.type === 'mvhd');
  if (movieHeaders.length !== 1) throw Error('MP4 benötigt genau eine mvhd-Box.');
  const movie = headerTimes(moovBytes, movieHeaders[0], 'mvhd');
  const defaults = parseTrex(moovBytes, root);
  if (containsAscii(moovBytes, 'iTunSMPB')) throw Error('MP4 enthält iTunSMPB-AAC-Priming-Metadaten, deren Padding-/Delay-Override ZERO derzeit nicht sicher interpretiert.');
  const tracks = new Map<number, InternalTrack>();
  for (const trak of top.filter(x => x.type === 'trak')) {
    throwIfVideoAborted(signal);
    const parts = kids(moovBytes, trak), tkhd = parts.filter(x => x.type === 'tkhd'), mdias = parts.filter(x => x.type === 'mdia');
    if (tkhd.length !== 1 || mdias.length !== 1) throw Error('MP4-trak benötigt genau eine tkhd- und mdia-Box.');
    const tk = headerTimes(moovBytes, tkhd[0], 'tkhd'), mdia = mdias[0], mediaParts = kids(moovBytes, mdia);
    const handlers = mediaParts.filter(x => x.type === 'hdlr');
    if (handlers.length !== 1) throw Error('MP4-mdia benötigt genau eine hdlr-Box.');
    const kind = handlerKind(moovBytes, handlers[0]);
    if (kind !== 'vide' && kind !== 'soun') continue;
    const mdhds = mediaParts.filter(x => x.type === 'mdhd'), minfs = mediaParts.filter(x => x.type === 'minf');
    if (mdhds.length !== 1 || minfs.length !== 1) throw Error('MP4-Track-Zeitmetadaten fehlen.');
    const media = headerTimes(moovBytes, mdhds[0], 'mdhd'), stbls = kids(moovBytes, minfs[0]).filter(x => x.type === 'stbl');
    if (stbls.length !== 1) throw Error('MP4-Track benötigt genau eine stbl-Box.');
    const stbl = stbls[0];
    if (kids(moovBytes, stbl).some(x => x.type === 'cslg')) throw Error('MP4-cslg-Kompositionstime-Shift wird nicht sicher interpretiert.');
    const codec = sampleCodec(moovBytes, stbl);
    if (tracks.has(tk.id)) throw Error('MP4-Track-ID ist doppelt.');
    const track: InternalTrack = {
      id: tk.id, kind, scale: media.scale, mdhdDuration: media.duration, tkhdDuration: tk.duration,
      codec, sampleCount: 0, decodeStart: 0, decodeEnd: 0, intervals: [], minOffset: Number.POSITIVE_INFINITY, maxOffset: Number.NEGATIVE_INFINITY, edits: parseEdits(moovBytes, trak),
    };
    parseClassicSamples(moovBytes, track, stbl, sampleCountFromSizes(moovBytes, stbl));
    tracks.set(track.id, track);
  }
  let totalSamples = 0;
  for (const moofBytes of moofs) {
    throwIfVideoAborted(signal);
    const rootsMoof = parseBoxes(moofBytes, 0, moofBytes.length);
    if (rootsMoof.length !== 1 || rootsMoof[0].type !== 'moof') throw Error('MP4-moof-Struktur ist ungültig.');
    parseFragments(moofBytes, rootsMoof[0], tracks, defaults, allowRecorderLeadIn);
  }
  throwIfVideoAborted(signal);
  // Chromium's fragmented AVC output writes mdhd and tkhd using the
  // same millisecond count. In streaming mode that count can cover only
  // the initial fragments. The actual span comes from the sample timestamps.
  const chromiumFragmentHeader = (track: InternalTrack) =>
    moofs.length > 0 && defaults.has(track.id) && movie.scale === 1000 && hasChromiumFragmentHeader(track);
  for (const track of tracks.values()) {
    throwIfVideoAborted(signal);
    totalSamples += track.sampleCount;
    if (totalSamples > MAX_TOTAL_SAMPLES) throw Error('MP4 überschreitet das sichere Gesamtlimit für Zeitachsen-Samples.');
    if (!track.sampleCount || !track.decodeEnd) throw Error('MP4-Track enthält keine zeitlich nachweisbaren Samples.');
    const tolerance = Math.max(2, track.scale * 0.001);
    const decodeDuration = track.decodeEnd - track.decodeStart;
    if (track.mdhdDuration && !chromiumFragmentHeader(track) &&
        Math.abs(track.mdhdDuration - decodeDuration) > tolerance &&
        Math.abs(track.mdhdDuration - track.decodeEnd) > tolerance) throw Error('MP4-mdhd-Dauer stimmt nicht mit der DTS-Sample-Summe überein.');
  }
  const reports = Array.from(tracks.values()).map(track => {
    const p = presentation(track, movie.scale);
    const movieDuration = p.editDurationTicks === null ? p.durationSec : p.editDurationTicks / movie.scale;
    const headerDuration = track.tkhdDuration / movie.scale;
    const initialFragmentDuration = chromiumFragmentHeader(track) && !movie.duration && headerDuration < movieDuration;
    if (track.tkhdDuration && !initialFragmentDuration &&
        Math.abs(headerDuration - movieDuration) > 0.25) throw Error('MP4-tkhd-Dauer stimmt nicht mit der editierten Track-Zeitachse überein.');
    return {
      id: track.id, kind: track.kind, timescale: track.scale, sampleCount: track.sampleCount,
      durationTicks: track.decodeEnd - track.decodeStart, durationSec: p.durationSec, presentationStartSec: p.startSec,
      presentationEndSec: p.endSec, codec: track.codec,
      primingSec: p.primingSec, paddingSec: p.paddingSec,
      primingMetadata: track.kind !== 'soun' || track.codec !== 'mp4a' ? 'not-applicable' as const : track.edits ? 'edit-list' as const : 'not-signalled' as const,
      minCompositionOffsetTicks: track.minOffset, maxCompositionOffsetTicks: track.maxOffset,
    };
  });
  throwIfVideoAborted(signal);
  const videoTracks = reports.filter(x => x.kind === 'vide');
  const audioTracks = reports.filter(x => x.kind === 'soun');
  if (videoTracks.length !== 1 || audioTracks.length > 1) throw Error('MP4 muss genau einen Videotrack und höchstens einen Audiotrack enthalten.');
  const v = videoTracks[0];
  const a = audioTracks[0] ?? null;
  const movieSec = movie.duration ? movie.duration / movie.scale : null;
  const longestTrackDuration = Math.max(v.durationSec, a?.durationSec ?? 0);
  if (movieSec !== null && Math.abs(movieSec - longestTrackDuration) > 0.25) throw Error('MP4-mvhd-Dauer stimmt nicht mit der längsten editierten Track-Zeitachse überein.');
  return {
    movieDurationSec: movieSec, video: v, audio: a,
    avDurationDeltaSec: a ? Math.abs(v.durationSec - a.durationSec) : null,
    avStartDeltaSec: a ? Math.abs(v.presentationStartSec - a.presentationStartSec) : null,
    avEndDeltaSec: a ? Math.abs(v.presentationEndSec - a.presentationEndSec) : null,
  };
}
export function assertMp4TimelineMatches(report: Mp4TimelineReport, expectedDurationSec: number, expectAudio: boolean) {
  if (!Number.isFinite(expectedDurationSec) || expectedDurationSec <= 0 || expectedDurationSec > 1200) throw Error('MP4-erwartete Dauer liegt außerhalb des erlaubten 1.200-Sekunden-Limits.');
  const tolerance = Math.max(0.25, 1 / 24 + 0.02);
  if (report.video.durationSec > 1200.001 || report.video.presentationEndSec > 1200.001) throw Error('MP4-PTS überschreitet die harte 20-Minuten-Grenze.');
  if ((report.audio?.presentationEndSec ?? 0) > 1200.001 || (report.audio?.durationSec ?? 0) > 1200.001 || (report.movieDurationSec ?? 0) > 1200.001) throw Error('MP4-Audio- oder Movie-PTS überschreitet die harte 20-Minuten-Grenze.');
  if (Math.abs(report.video.durationSec - expectedDurationSec) > tolerance) throw Error('MP4-Videotrack ist kürzer oder länger als die gerenderte Timeline.');
  if (Math.abs(report.video.presentationStartSec) > tolerance || Math.abs(report.video.presentationEndSec - expectedDurationSec) > tolerance) throw Error('MP4-Video-PTS-Anfang oder -Ende stimmt nicht mit der gerenderten Timeline überein.');
  if (report.movieDurationSec !== null && Math.abs(report.movieDurationSec - expectedDurationSec) > tolerance) throw Error('MP4-Containerdauer stimmt nicht mit der gerenderten Timeline überein.');
  if (!expectAudio && report.audio) throw Error('MP4 enthält eine unerwartete Audiospur. Kein Export freigegeben.');
  if (expectAudio) {
    if (!report.audio) throw Error('MP4-Audiozeitachse fehlt trotz angeforderter Audiospur.');
    if (report.avDurationDeltaSec === null || report.avDurationDeltaSec > 0.25 ||
        report.avStartDeltaSec === null || report.avStartDeltaSec > 0.25 ||
        report.avEndDeltaSec === null || report.avEndDeltaSec > 0.25) {
      const milliseconds = (seconds: number | null) => seconds === null ? 'unbekannt' : `${Math.round(seconds * 1000)} ms`;
      throw Error(
        'MP4-Audio und Video besitzen keine ausreichend synchronen PTS-Anfangs-, End- und Dauermarken. ' +
        `Abweichung am Anfang ${milliseconds(report.avStartDeltaSec)}, am Ende ${milliseconds(report.avEndDeltaSec)}, bei der Dauer ${milliseconds(report.avDurationDeltaSec)}.`
      );
    }
  }
}
