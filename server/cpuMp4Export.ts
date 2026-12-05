import { execFile } from 'node:child_process';
import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { CPU_MP4_MAX_INPUT_BYTES, cpuMp4Duration } from '../lib/cpuMp4ExportPolicy.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../lib/videoValidation.ts';
import { inspectMp4Tracks } from '../lib/mp4Tracks.ts';
import { inspectMp4Timeline, assertMp4TimelineMatches } from '../lib/mp4Timeline.ts';
import { supportedCpuMp4VideoGeometry, type CpuMp4VideoGeometry } from './mediaUtils.ts';

const run = promisify(execFile);
let busy = false;
export class CpuMp4Unavailable extends Error {}

/** No process or model is started unless the installation explicitly enables this local CPU path. */
export async function cpuMp4Available(): Promise<boolean> {
  if (process.env.ZERO_CPU_MP4_EXPORT !== '1') return false;
  try {
    const [encoders] = await Promise.all([
      run('ffmpeg', ['-hide_banner', '-encoders'], { timeout: 5000, maxBuffer: 512 * 1024 }),
      run('ffprobe', ['-version'], { timeout: 5000, maxBuffer: 64 * 1024 }),
    ]);
    return /\blibx264\b/.test(encoders.stdout) && /\baac\s/.test(encoders.stdout);
  } catch { return false; }
}

/** Private, bounded temporary files; no remote URLs, model calls, database writes or shell. */
export async function withCpuMp4Export<T>(input: Readable, expectedDuration: number, expectAudio: boolean,
  signal: AbortSignal, deliver: (file: string, size: number) => Promise<T>): Promise<T> {
  cpuMp4Duration(expectedDuration);
  signal.throwIfAborted();
  if (busy) throw new CpuMp4Unavailable('CPU-MP4-Konverter ist bereits belegt.');
  busy = true;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), 'zero-mp4-'));
    const source = join(dir, 'input.webm'), target = join(dir, 'output.mp4');
    let total = 0;
    const limiter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;
      if (total > CPU_MP4_MAX_INPUT_BYTES) return callback(new RangeError('CPU-MP4-Eingabe überschreitet 32 MiB.'));
      callback(null, chunk);
    }});
    await pipeline(input, limiter, createWriteStream(source, { flags: 'wx' }), { signal });
    const fd = await open(source, 'r');
    try {
      const head = Buffer.alloc(4);
      if ((await fd.read(head)).bytesRead !== 4 || head.toString('hex') !== '1a45dfa3') throw new Error('CPU-Konverter erwartet WebM-Daten.');
    } finally { await fd.close(); }
    const config = { signal, timeout: 20_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL' as const };
    const { stdout } = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-f', 'matroska',
      '-show_entries', 'stream=codec_type,codec_name,width,height,channels,sample_rate,sample_aspect_ratio:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', source], config);
    const streams = JSON.parse(stdout).streams as Array<CpuMp4VideoGeometry & {codec_type: string; codec_name: string; channels?: number; sample_rate?: string}>;
    const video = streams.filter(s => s.codec_type === 'video'), audio = streams.filter(s => s.codec_type === 'audio');
    if (video.length !== 1 || audio.length !== Number(expectAudio) || streams.length !== video.length + audio.length ||
      !['vp8', 'vp9'].includes(video[0].codec_name) ||
      !supportedCpuMp4VideoGeometry(video[0]) ||
      audio.some(s => s.codec_name !== 'opus' || ![1, 2].includes(s.channels ?? 0) || Number(s.sample_rate) !== 48000)) {
      throw new Error('Nicht unterstützte WebM-Spuren oder Auflösung.');
    }
    // Do not trim to the requested length: a longer or shorter capture must fail validation.
    // The extra 1 s is solely a hard CPU/output bound, not a way to repair a bad timeline.
    await run('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe', '-threads', '1',
      '-f', 'matroska', '-i', source, '-map', '0:v:0', ...(expectAudio ? ['-map', '0:a:0'] : ['-an']),
      '-filter_threads', '1', '-c:v', 'libx264', '-threads:v', '1', '-preset', 'ultrafast', '-crf', '20',
      '-profile:v', 'baseline', '-level:v', '4.0', '-pix_fmt', 'yuv420p', '-r', '24', '-fps_mode', 'cfr',
      ...(expectAudio ? ['-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '128k', '-af', 'volume=0.6', '-ar', '48000', '-ac', '2'] : []),
      '-map_metadata', '-1', '-map_chapters', '-1', '-t', String(expectedDuration + 1), '-fs', String(MAX_VIDEO_EXPORT_BYTES),
      '-movflags', '+faststart', '-f', 'mp4', target], { ...config, timeout: 180_000 });
    signal.throwIfAborted();
    const { size } = await stat(target);
    if (!size || size > MAX_VIDEO_EXPORT_BYTES) throw new Error('CPU-MP4-Dateigröße ungültig.');
    const blob = await openAsBlob(target, { type: 'video/mp4' });
    const tracks = await inspectMp4Tracks(blob, signal);
    if (!tracks.hasVideoSamples || tracks.hasAudioTrack !== expectAudio || (expectAudio && !tracks.hasAudioSamples)) throw new Error('CPU-MP4-Spuren unvollständig.');
    assertMp4TimelineMatches(await inspectMp4Timeline(blob, signal), expectedDuration, expectAudio);
    signal.throwIfAborted();
    return await deliver(target, size);
  } finally {
    try { if (dir) await rm(dir, { recursive: true, force: true }); }
    finally { busy = false; }
  }
}
