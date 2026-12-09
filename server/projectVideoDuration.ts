import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Response } from 'express';
import { MAX_LTX_SCENE_DURATION_SEC, MAX_LTX_SOURCE_DURATION_SEC } from '../lib/fullSceneProduction.ts';
import { isValidProjectVideoPayload } from './projectVideoStore.ts';

const execFileAsync = promisify(execFile);
const MAX_CONCURRENT_PROBES = 2;
const MAX_PROBE_OUTPUT_BYTES = 32 * 1024 * 1024;
let activeProbes = 0;

type DurationCheck =
  | { status: 'valid'; durationSec: number }
  | { status: 'invalid' | 'too-long' | 'unavailable' | 'busy' };
export type ProjectVideoSource = 'scene' | 'import' | 'ltx';

interface ProbePacket {
  codec_type?: string;
  stream_index?: number;
  pts_time?: string;
  duration_time?: string;
}

function readSeconds(value: string | undefined): number {
  return typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
}

function checkPacketTimeline(packets: ProbePacket[], declaredDuration: number, maxDuration: number): DurationCheck {
  if (declaredDuration > maxDuration) return { status: 'too-long' };

  let hasVideo = false;
  let earliestVideoTimestamp = 0;
  let latestEnd = 0;
  const streamTails = new Map<number, { knownEnd: number; unknownEnd: number }>();

  for (const packet of packets) {
    if (packet.codec_type !== 'video' && packet.codec_type !== 'audio') continue;
    const timestamp = readSeconds(packet.pts_time);
    const duration = readSeconds(packet.duration_time);
    if (!Number.isFinite(timestamp) || typeof packet.stream_index !== 'number') return { status: 'invalid' };
    if (timestamp >= maxDuration) return { status: 'too-long' };
    if (packet.codec_type === 'video') {
      hasVideo = true;
      earliestVideoTimestamp = Math.min(earliestVideoTimestamp, timestamp);
    }

    const tail = streamTails.get(packet.stream_index) ?? { knownEnd: -Infinity, unknownEnd: -Infinity };
    if (Number.isFinite(duration) && duration > 0) {
      // Add in ffprobe's reported unit so the exact limit is not affected by
      // floating-point rounding in the sum.
      const endMicros = Math.round(timestamp * 1_000_000) + Math.round(duration * 1_000_000);
      const end = endMicros / 1_000_000;
      tail.knownEnd = Math.max(tail.knownEnd, end);
      latestEnd = Math.max(latestEnd, end);
    } else {
      tail.unknownEnd = Math.max(tail.unknownEnd, timestamp);
    }
    streamTails.set(packet.stream_index, tail);
  }

  const spanMicros = Math.round(latestEnd * 1_000_000) - Math.round(earliestVideoTimestamp * 1_000_000);
  if (spanMicros > maxDuration * 1_000_000) return { status: 'too-long' };
  if (!hasVideo || latestEnd <= 0) return { status: 'invalid' };
  // A packet without duration at the end of a stream cannot be bounded by
  // timestamps from that stream.
  for (const tail of streamTails.values()) {
    if (tail.unknownEnd >= tail.knownEnd) return { status: 'invalid' };
  }
  return { status: 'valid', durationSec: Math.max(spanMicros / 1_000_000, declaredDuration || 0) };
}

export async function checkProjectVideoDuration(
  payload: Buffer,
  contentType: string,
  source: ProjectVideoSource,
): Promise<DurationCheck> {
  if (!isValidProjectVideoPayload(payload, contentType)) return { status: 'invalid' };
  const maxDuration = source === 'ltx' ? MAX_LTX_SOURCE_DURATION_SEC : Infinity;
  if (activeProbes >= MAX_CONCURRENT_PROBES) return { status: 'busy' };
  activeProbes++;

  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'zero-video-probe-'));
    const input = join(directory, 'clip');
    await writeFile(input, payload, { mode: 0o600 });

    const format = contentType === 'video/mp4' ? 'mov' : 'matroska';
    const { stdout, stderr } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-protocol_whitelist', 'file',
      '-f', format,
      ...(format === 'mov' ? ['-enable_drefs', '0'] : []),
      '-show_entries', 'packet=codec_type,stream_index,pts_time,duration_time:format=duration',
      '-of', 'json',
      '-i', input,
    ], { timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: MAX_PROBE_OUTPUT_BYTES });
    if (stderr) return { status: 'invalid' };

    const report = JSON.parse(stdout) as { packets?: ProbePacket[]; format?: { duration?: string } };
    if (!Array.isArray(report.packets)) return { status: 'invalid' };
    return checkPacketTimeline(report.packets, readSeconds(report.format?.duration), maxDuration);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'ENOSPC' || code === 'EROFS') {
      return { status: 'unavailable' };
    }
    return { status: 'invalid' };
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      activeProbes--;
    }
  }
}

/** Respond consistently for binary scene uploads and inline video imports. */
export function rejectProjectVideo(res: Response, status: Exclude<DurationCheck['status'], 'valid'>) {
  if (status === 'busy' || status === 'unavailable') {
    if (status === 'busy') res.setHeader('Retry-After', '5');
    return res.status(503).json({ error: 'Videodauer kann derzeit nicht geprüft werden.' });
  }
  return res.status(422).json({
    error: status === 'too-long'
      ? `LTX-Quellclip überschreitet ${MAX_LTX_SCENE_DURATION_SEC} Sekunden plus einen Exportframe. Die geplante Szene bleibt auf ${MAX_LTX_SCENE_DURATION_SEC} Sekunden begrenzt.`
      : 'Die Dauer des Videos konnte nicht bestätigt werden.',
  });
}
