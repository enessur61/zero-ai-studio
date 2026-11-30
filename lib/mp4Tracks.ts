export interface Mp4TrackPresence {
  hasVideoTrack: boolean;
  hasAudioTrack: boolean;
}

interface Mp4Box { type: string; offset: number; size: number; headerSize: number; }
const MAX_MOOV_BYTES = 64 * 1024 * 1024;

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
  } else if (size32 === 0) {
    size = availableBytes;
  } else {
    size = size32;
  }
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

function readHandlerType(data: Uint8Array, box: Mp4Box): string | null {
  // hdlr: box header (8), version/flags (4), pre_defined (4), handler_type (4).
  if (box.size < box.headerSize + 12) return null;
  const start = box.offset + box.headerSize + 8;
  return String.fromCharCode(data[start], data[start + 1], data[start + 2], data[start + 3]);
}

/** Reads only MP4 metadata; the potentially huge mdat payload stays untouched. */
export async function inspectMp4Tracks(blob: Blob): Promise<Mp4TrackPresence> {
  let offset = 0;
  let foundFtyp = false;
  let moovBytes: Uint8Array | null = null;
  let moovHeaderSize = 8;
  while (offset < blob.size) {
    const remaining = blob.size - offset;
    const headerBytes = new Uint8Array(await blob.slice(offset, Math.min(blob.size, offset + 16)).arrayBuffer());
    const box = readBoxHeader(headerBytes, 0, remaining);
    if (box.type === 'ftyp') foundFtyp = true;
    if (box.type === 'moov') {
      if (box.size > MAX_MOOV_BYTES) throw new Error('MP4-Metadaten überschreiten das sichere Prüflimit.');
      moovHeaderSize = box.headerSize;
      moovBytes = new Uint8Array(await blob.slice(offset, offset + box.size).arrayBuffer());
    }
    offset += box.size;
    if (box.size === remaining) break;
  }
  if (!foundFtyp || !moovBytes) throw new Error('MP4 ist unvollständig: Datei- oder Track-Metadaten (ftyp/moov) fehlen.');

  const moovBoxes = listBoxes(moovBytes, moovHeaderSize, moovBytes.length);
  let hasVideoTrack = false;
  let hasAudioTrack = false;
  for (const trak of moovBoxes.filter((box) => box.type === 'trak')) {
    const trakBoxes = listBoxes(moovBytes, trak.offset + trak.headerSize, trak.offset + trak.size);
    const mdia = trakBoxes.find((box) => box.type === 'mdia');
    if (!mdia) continue;
    const mediaBoxes = listBoxes(moovBytes, mdia.offset + mdia.headerSize, mdia.offset + mdia.size);
    const handler = mediaBoxes.find((box) => box.type === 'hdlr');
    if (!handler) continue;
    const kind = readHandlerType(moovBytes, handler);
    if (kind === 'vide') hasVideoTrack = true;
    if (kind === 'soun') hasAudioTrack = true;
  }
  return { hasVideoTrack, hasAudioTrack };
}
