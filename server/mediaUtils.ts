import { naturalVideoSize, parseSampleAspectRatio, streamRotation } from '../lib/vendor/hyperframes/mediaDisplaySize.ts';

export interface ParsedBase64DataUrl {
  mimeType: string;
  data: string;
  byteLength: number;
}

/** Parse and bound an uploaded base64 data URL before forwarding it to a model provider. */
export function parseBase64DataUrl(
  value: string,
  allowedMimeTypes: readonly string[],
  maxBytes: number
): ParsedBase64DataUrl | null {
  const match = value.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) return null;

  const mimeType = match[1].toLowerCase();
  if (!allowedMimeTypes.includes(mimeType)) return null;

  const data = match[2];
  const decoded = Buffer.from(data, 'base64');
  const canonical = decoded.toString('base64').replace(/=+$/, '');
  if (!decoded.length || canonical !== data.replace(/=+$/, '')) return null;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || decoded.length > maxBytes) return null;

  return { mimeType, data, byteLength: decoded.length };
}

export interface CpuMp4VideoGeometry {
  width?: number;
  height?: number;
  sample_aspect_ratio?: string;
  side_data_list?: { rotation?: number | string }[];
  tags?: Record<string, string | undefined>;
}

/** A browser recording must keep its authored display geometry; never accept
 * a coded-size match alone when ffprobe reports anamorphic or rotated video. */
export function supportedCpuMp4VideoGeometry(stream: CpuMp4VideoGeometry): boolean {
  const { width, height, sample_aspect_ratio: sar } = stream;
  if (width === undefined || height === undefined ||
      !['1080x1920', '1920x1080', '720x1280', '1280x720'].includes(`${width}x${height}`)) return false;
  if (sar !== undefined && sar !== 'N/A' && sar !== '0:1') {
    if (typeof sar !== 'string' || !/^\d{1,10}:\d{1,10}$/.test(sar)) return false;
    const [num, den] = sar.split(':').map(Number);
    if (num <= 0 || den <= 0) return false;
  }
  const rotations = [stream.tags?.rotate, ...(stream.side_data_list ?? []).map(data => data.rotation)];
  if (rotations.some(value => value !== undefined &&
      ((typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) ||
      !Number.isFinite(Number(value)) || Number(value) % 360 !== 0))) return false;
  const rotation = streamRotation(stream);
  const sampleAspectRatio = parseSampleAspectRatio(sar);
  const display = naturalVideoSize({ width, height, sampleAspectRatio, rotation });
  return display.width === width && display.height === height && rotation === undefined;
}
