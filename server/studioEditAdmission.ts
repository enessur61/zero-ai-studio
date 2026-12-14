import { inflateSync } from 'node:zlib';
import { crc32 } from './zipExporter.ts';
import { inspectFluxJpeg } from './fluxImage.ts';
import { assertImageGeometry, inspectRasterDataUrl } from '../lib/localImageExport.ts';
import { inspectGeneratedStudioWavBytes } from '../lib/studioWavQuality.ts';
import { CANVAS_EDITOR, PCM_EDITOR, sameStudioEdit } from '../lib/studioEditReceipt.ts';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';

const invalid = () => new Error('Das lokale Bearbeitungsergebnis ist unvollständig oder ungültig.');

/** Only the studio canvas profile, not a general PNG upload decoder. The
 * browser already decodes and compares the pixels, including alpha. Verify
 * the complete stored stream, dimensions, CRCs, row lengths and filters. */
function verifyCanvasPng(bytes: Buffer) {
  let width = 0, height = 0, stride = 0, chunks = 0, end = false, pastData = false;
  const data: Buffer[] = [];
  for (let i = 8; i < bytes.length;) {
    if (++chunks > 4096 || i + 12 > bytes.length || end) throw invalid();
    const length = bytes.readUInt32BE(i);
    const type = bytes.toString('latin1', i + 4, i + 8);
    const next = i + length + 12;
    if (next > bytes.length || !/^[a-zA-Z]{4}$/.test(type) ||
        crc32(bytes.subarray(i + 4, next - 4)) !== bytes.readUInt32BE(next - 4)) throw invalid();
    const body = bytes.subarray(i + 8, next - 4);
    if (data.length && type !== 'IDAT') pastData = true;
    if (type === 'IHDR') {
      if (i !== 8 || length !== 13 || body[8] !== 8 || ![2, 6].includes(body[9]) || body[10] || body[11] || body[12]) throw invalid();
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assertImageGeometry(width, height);
      if (Math.max(width, height) > 2048) throw invalid();
      stride = 1 + width * (body[9] === 6 ? 4 : 3);
    } else if (!width) throw invalid();
    else if (type === 'IDAT') {
      if (pastData) throw invalid();
      data.push(body);
    } else if (type === 'IEND') {
      if (length || !data.length) throw invalid();
      end = true;
    } else if (/^[A-Z]/.test(type) || ['acTL', 'fcTL', 'fdAT'].includes(type)) throw invalid();
    i = next;
  }
  if (!end) throw invalid();
  const packed = Buffer.concat(data);
  const decoded = inflateSync(packed, { maxOutputLength: stride * height, info: true }) as unknown as {
    buffer: Buffer; engine: { bytesWritten: number };
  };
  if (decoded.engine.bytesWritten !== packed.length || decoded.buffer.length !== stride * height) throw invalid();
  for (let i = 0; i < decoded.buffer.length; i += stride) if (decoded.buffer[i] > 4) throw invalid();
}

function verifyEdit(asset: ProjectAsset, rawDuration: unknown) {
  if (asset.voiceLabel !== undefined) throw invalid();
  if (asset.modelId === PCM_EDITOR) {
    const prefix = 'data:audio/wav;base64,';
    if (asset.type !== 'audio' || asset.sourceText !== undefined || !asset.url.startsWith(prefix)) throw invalid();
    const bytes = Buffer.from(asset.url.slice(prefix.length), 'base64');
    if (bytes.length < 44 || prefix + bytes.toString('base64') !== asset.url) throw invalid();
    const channels = bytes.readUInt16LE(22), sampleRate = bytes.readUInt32LE(24);
    if (channels !== 1 && channels !== 2) throw invalid();
    const frames = (bytes.length - 44) / (channels * 2);
    const { durationSec } = inspectGeneratedStudioWavBytes(bytes, { channels, sampleRate, frames });
    if (durationSec < .05 || rawDuration !== durationSec || asset.durationSec !== durationSec) throw invalid();
    return;
  }
  if (asset.type !== 'image' || rawDuration !== undefined) throw invalid();
  // A file or a library reference is not a canvas export. Preserve the
  // original formats, including animated GIF/WebP and local templates.
  if (asset.modelId !== CANVAS_EDITOR) {
    if (asset.modelId === 'zero-local-upload' || asset.url.startsWith('data:')) inspectRasterDataUrl(asset.url);
    return;
  }
  const { mime } = inspectRasterDataUrl(asset.url);
  const data = asset.url.slice(asset.url.indexOf(',') + 1);
  if (mime === 'image/png') verifyCanvasPng(Buffer.from(data, 'base64'));
  else if (mime === 'image/jpeg') {
    const { width, height } = inspectFluxJpeg(data);
    assertImageGeometry(width, height);
    if (Math.max(width, height) > 2048) throw invalid();
  } else throw invalid();
}

/** A media-only write advances updatedAt without bumping the script version.
 * The only stale request that can succeed is a read-back of an exact edit. */
export function admitStudioEdit(project: StudioProject, asset: ProjectAsset, body: {
  expectedVersion?: unknown; expectedUpdatedAt?: unknown; durationSec?: unknown; directorRole?: unknown;
}) {
  if (![PCM_EDITOR, CANVAS_EDITOR, 'zero-local-upload', 'zero-studio-reference'].includes(asset.modelId)) return;
  const conflict = { status: 409, error: 'Das Zielprojekt hat sich geändert. Bitte den Projektstand neu laden.' } as const;
  if (body.directorRole !== undefined || body.expectedVersion !== project.version ||
      typeof body.expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(body.expectedUpdatedAt)) ||
      Date.parse(body.expectedUpdatedAt) > Date.parse(project.updatedAt)) return conflict;
  try { verifyEdit(asset, body.durationSec); }
  catch { return { status: 400, error: invalid().message } as const; }
  const existing = project.assets.find(candidate => sameStudioEdit(candidate, asset));
  if (!existing && body.expectedUpdatedAt !== project.updatedAt) return conflict;
  return { status: 200, existing } as const;
}
