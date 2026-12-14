import { audioBufferToWavBlob } from './localAudioSynth.ts';
import { inspectGeneratedStudioWav } from './studioWavQuality.ts';
import { audioDbToGain, audioGainToDb } from './vendor/hyperframes/audioPeak.ts';
import { clampFadesToDuration } from './vendor/hyperframes/audioFade.ts';
import { resampleSteps } from './vendor/hyperframes/audioResample.ts';

// Offline, bounded PCM editing. Never decode a remote URL, call a provider,
// resample implicitly, mutate a source take, or relax its original quality gate.
export const STUDIO_AUDIO_EXPORT_RATES = [16000, 24000, 44100, 48000] as const;
export type StudioAudioExportRate = typeof STUDIO_AUDIO_EXPORT_RATES[number];
export const MAX_STUDIO_AUDIO_SECONDS = 60;
export const MAX_STUDIO_AUDIO_BYTES = 12 * 1024 * 1024;
const WAVEFORM_BINS = 96;
const PEAK_CEILING = audioDbToGain(-1);
const WAV_PREFIX = /^data:audio\/(?:wav|x-wav|wave|vnd\.wave);base64,/i;

export interface StudioPcmAudio {
  sampleRate: number;
  channels: readonly Float32Array[];
  frames: number;
}
export interface StudioAudioStats {
  peak: number;
  rms: number;
  durationSec: number;
  clippedSamples: number;
  waveform: readonly { low: number; high: number }[];
}
export interface StudioAudioEdit {
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  gainDb: number;
  normalizePeak: boolean;
  mono: boolean;
  exportRate?: StudioAudioExportRate;
  /** Explicit montage length. Silence follows the edited signal, never a loop. */
  padToSec?: number;
}
export interface StudioAudioResult {
  blob: Blob;
  stats: StudioAudioStats;
  sampleRate: number;
  channels: 1 | 2;
  frames: number;
  appliedGainDb: number;
  gainLimited: boolean;
  quality?: StudioAudioQualityReport;
}

function invalidWav(): Error { return new Error('Nur vollständige PCM16-WAV-Dateien (Mono/Stereo, 8–48 kHz, bis 60 Sekunden) werden lokal unterstützt.'); }
function assertPcm(source: StudioPcmAudio): void {
  if (!Number.isSafeInteger(source.sampleRate) || source.sampleRate < 8000 || source.sampleRate > 48000 ||
      !Number.isSafeInteger(source.frames) || source.frames < Math.ceil(source.sampleRate * .05) || source.frames > source.sampleRate * MAX_STUDIO_AUDIO_SECONDS ||
      (source.channels.length !== 1 && source.channels.length !== 2) ||
      source.channels.some(channel => !(channel instanceof Float32Array) || channel.length !== source.frames)) throw invalidWav();
}

export function isEmbeddedStudioWav(value: unknown): value is string {
  return typeof value === 'string' && value.length <= Math.ceil(MAX_STUDIO_AUDIO_BYTES / 3) * 4 + 64 && WAV_PREFIX.test(value);
}

export function embeddedStudioWav(value: string): Blob {
  if (!isEmbeddedStudioWav(value)) throw invalidWav();
  const encoded = value.slice(value.indexOf(',') + 1);
  const size = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  if (encoded.length % 4 || size < 44 || size > MAX_STUDIO_AUDIO_BYTES || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw invalidWav();
  // Decode in bounded multiples of four; do not make a giant argument list or
  // transient array of millions of JS numbers on a phone.
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (let i = 0; i < encoded.length; i += 16384) {
    const chunk = atob(encoded.slice(i, i + 16384));
    for (let j = 0; j < chunk.length; j++) bytes[offset++] = chunk.charCodeAt(j);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

/** Parse actual RIFF chunks, including padded non-audio metadata. Check all
 * lengths, frame geometry and the format before allocating decoded PCM. */
export async function readStudioPcmWav(blob: Blob): Promise<StudioPcmAudio> {
  if (blob.size < 44 || blob.size > MAX_STUDIO_AUDIO_BYTES || (blob.type && !/^audio\/(?:wav|x-wav|wave|vnd\.wave)$/i.test(blob.type) && blob.type !== 'application/octet-stream')) throw invalidWav();
  const v = new DataView(await blob.arrayBuffer());
  const tag = (offset: number, name: string) => offset + 4 <= v.byteLength && [...name].every((c, i) => v.getUint8(offset + i) === c.charCodeAt(0));
  if (!tag(0, 'RIFF') || !tag(8, 'WAVE') || v.getUint32(4, true) !== v.byteLength - 8) throw invalidWav();
  let format: { channels: number; sampleRate: number; blockAlign: number } | undefined;
  let data: { offset: number; length: number } | undefined;
  let chunks = 0;
  for (let p = 12; p < v.byteLength;) {
    if (++chunks > 256 || p + 8 > v.byteLength) throw invalidWav();
    const length = v.getUint32(p + 4, true), offset = p + 8, end = offset + length + (length % 2);
    if (end > v.byteLength) throw invalidWav();
    if (tag(p, 'fmt ')) {
      if (format || (length !== 16 && length !== 18) || v.getUint16(offset, true) !== 1 ||
          v.getUint16(offset + 14, true) !== 16 || (length === 18 && v.getUint16(offset + 16, true) !== 0)) throw invalidWav();
      const channels = v.getUint16(offset + 2, true), sampleRate = v.getUint32(offset + 4, true), blockAlign = v.getUint16(offset + 12, true);
      if ((channels !== 1 && channels !== 2) || sampleRate < 8000 || sampleRate > 48000 || blockAlign !== channels * 2 || v.getUint32(offset + 8, true) !== sampleRate * blockAlign) throw invalidWav();
      format = { channels, sampleRate, blockAlign };
    } else if (tag(p, 'data')) {
      if (data) throw invalidWav();
      data = { offset, length };
    }
    p = end;
  }
  if (!format || !data || data.length % format.blockAlign) throw invalidWav();
  const frames = data.length / format.blockAlign;
  if (frames < Math.ceil(format.sampleRate * .05) || frames > format.sampleRate * MAX_STUDIO_AUDIO_SECONDS) throw invalidWav();
  const channels = Array.from({ length: format.channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let ch = 0; ch < channels.length; ch++) {
    channels[ch][i] = v.getInt16(data.offset + (i * channels.length + ch) * 2, true) / 32768;
  }
  return { sampleRate: format.sampleRate, channels, frames };
}

export function analyzeStudioAudio(source: StudioPcmAudio): StudioAudioStats {
  assertPcm(source);
  const waveform = Array.from({ length: WAVEFORM_BINS }, () => ({ low: 0, high: 0 }));
  let peak = 0, squares = 0, clippedSamples = 0;
  for (const channel of source.channels) for (let i = 0; i < source.frames; i++) {
    const sample = channel[i];
    if (!Number.isFinite(sample) || Math.abs(sample) > 1) throw invalidWav();
    const bin = waveform[Math.floor(i * WAVEFORM_BINS / source.frames)];
    bin.low = Math.min(bin.low, sample); bin.high = Math.max(bin.high, sample);
    peak = Math.max(peak, Math.abs(sample)); squares += sample * sample;
    if (sample >= 32767 / 32768 || sample <= -1) clippedSamples++;
  }
  return { peak, rms: Math.sqrt(squares / (source.frames * source.channels.length)), durationSec: source.frames / source.sampleRate, clippedSamples, waveform };
}

export function defaultStudioAudioEdit(source: StudioPcmAudio): StudioAudioEdit {
  return { startSec: 0, endSec: source.frames / source.sampleRate, fadeInSec: 0, fadeOutSec: 0, gainDb: 0, normalizePeak: false, mono: false };
}

/** Non-destructive trim, optional band-limited sample-rate conversion, fades
 * and guarded gain. A rate conversion can introduce new sample peaks: measure
 * the converted signal before limiting. Keep timing within one output sample. */
export async function renderStudioAudioEdit(source: StudioPcmAudio, edit: StudioAudioEdit, signal?: AbortSignal): Promise<StudioAudioResult> {
  signal?.throwIfAborted();
  assertPcm(source);
  const sourceRate = source.sampleRate;
  if (![edit.startSec, edit.endSec, edit.fadeInSec, edit.fadeOutSec, edit.gainDb].every(Number.isFinite) ||
      edit.startSec < 0 || edit.endSec > source.frames / sourceRate || edit.endSec <= edit.startSec ||
      edit.fadeInSec < 0 || edit.fadeOutSec < 0 || edit.fadeInSec > 10 || edit.fadeOutSec > 10 ||
      edit.gainDb < -24 || edit.gainDb > 12 || typeof edit.normalizePeak !== 'boolean' || typeof edit.mono !== 'boolean' ||
      (edit.exportRate !== undefined && !STUDIO_AUDIO_EXPORT_RATES.includes(edit.exportRate))) throw new Error('Ungültige Audio-Schnitt- oder Pegelwerte.');
  const start = Math.round(edit.startSec * sourceRate), end = Math.round(edit.endSec * sourceRate), sourceFrames = end - start;
  const sampleRate = edit.exportRate ?? sourceRate;
  const frames = Math.floor(sourceFrames * (sampleRate / sourceRate));
  if (sourceFrames < Math.ceil(sourceRate * .05) || frames < Math.ceil(sampleRate * .05)) throw new Error('Der Ausschnitt muss mindestens 0,05 Sekunden lang sein.');
  if (edit.padToSec !== undefined && (!Number.isInteger(edit.padToSec) || edit.padToSec < 2 ||
      edit.padToSec > MAX_STUDIO_AUDIO_SECONDS || edit.padToSec * sampleRate < frames)) {
    throw new Error('Die Zielzeit muss 2 bis 60 ganze Sekunden betragen und den gesamten Ausschnitt enthalten.');
  }
  const totalFrames = edit.padToSec === undefined ? frames : edit.padToSec * sampleRate;
  const channels = edit.mono || source.channels.length === 1 ? 1 : 2;
  const output: Float32Array[] = Array.from({ length: channels }, () => new Float32Array(sourceFrames));
  const convert = sampleRate !== sourceRate;
  const fades = clampFadesToDuration({ fadeIn: edit.fadeInSec, fadeOut: edit.fadeOutSec }, (frames - 1) / sampleRate);
  const fadeIn = fades.fadeIn * sampleRate, fadeOut = fades.fadeOut * sampleRate;
  const envelopeAt = (i: number) => (fadeIn > 0 ? Math.min(1, i / fadeIn) : 1) * (fadeOut > 0 ? Math.min(1, (frames - 1 - i) / fadeOut) : 1);
  let peak = 0;
  for (let i = 0; i < sourceFrames; i++) {
    const a = source.channels[0][start + i], b = source.channels[1]?.[start + i] ?? a;
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 1 || Math.abs(b) > 1) throw invalidWav();
    // Keep the original one-pass trim/fade path at the source sample rate.
    const envelope = convert ? 1 : envelopeAt(i);
    output[0][i] = (channels === 1 ? (a + b) / 2 : a) * envelope;
    if (channels === 2) output[1][i] = b * envelope;
    if (!convert) peak = Math.max(peak, Math.abs(output[0][i]), channels === 2 ? Math.abs(output[1][i]) : 0);
  }
  if (convert) {
    for (let ch = 0; ch < channels; ch++) {
      const steps = resampleSteps(output[ch], sourceRate, sampleRate);
      let step = steps.next(), count = 0;
      while (!step.done) {
        signal?.throwIfAborted();
        // Existing upstream generator yields every 4096 samples. Return to
        // the event loop in bounded batches so navigation/cancel can be seen.
        if (++count % 4 === 1) await new Promise<void>(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
        step = steps.next();
      }
      output[ch] = step.value;
      if (output[ch].length !== frames) throw new Error('Abweichende Sampleanzahl nach Abtastratenwandlung.');
    }
    for (let i = 0; i < frames; i++) {
      const envelope = envelopeAt(i);
      for (const channel of output) {
        channel[i] *= envelope;
        if (!Number.isFinite(channel[i])) throw invalidWav();
        peak = Math.max(peak, Math.abs(channel[i]));
      }
    }
  }
  if (peak === 0) throw new Error('Der Ausschnitt enthält kein Audiosignal.');
  const desiredGain = edit.normalizePeak ? PEAK_CEILING / peak : audioDbToGain(edit.gainDb);
  const gain = Math.min(desiredGain, PEAK_CEILING / peak, audioDbToGain(24));
  for (const channel of output) for (let i = 0; i < frames; i++) channel[i] *= gain;
  signal?.throwIfAborted();
  // Do this after resampling and fades. A new zero-filled tail never changes
  // gain, fade endpoints or a single sample of the edited signal.
  if (totalFrames > frames) {
    for (let ch = 0; ch < channels; ch++) {
      const extended = new Float32Array(totalFrames);
      extended.set(output[ch]);
      output[ch] = extended;
    }
  }
  const blob = audioBufferToWavBlob({ length: totalFrames, numberOfChannels: channels, sampleRate, getChannelData: ch => output[ch] });
  const verified = await inspectGeneratedStudioWav(blob, { frames: totalFrames, channels, sampleRate });
  signal?.throwIfAborted();
  const stats = analyzeStudioAudio({ frames: totalFrames, sampleRate, channels: output });
  return { blob, stats: { ...stats, ...verified, clippedSamples: 0 }, sampleRate, channels, frames: totalFrames,
    appliedGainDb: audioGainToDb(gain), gainLimited: gain < desiredGain - 1e-8 };
}

// A measured technical preparation profile, not declipping, denoising or
// restoration of speech. Keep independent channels unless mono is requested.
export const STUDIO_DC_LIMIT = .01;
export const STUDIO_MONO_RETENTION_LIMIT = .1;
export interface StudioAudioQuality {
  peak: number;
  dc: readonly number[];
  acRms: number;
  monoRetention: number;
  clippedSamples: number;
}
export interface StudioAudioQualityReport {
  before: StudioAudioQuality;
  after: StudioAudioQuality;
  repairs: readonly ('dc' | 'headroom' | 'container' | 'rate' | 'mono')[];
  reused: boolean;
}
export function inspectStudioAudioQuality(source: StudioPcmAudio): StudioAudioQuality {
  assertPcm(source);
  const sums = source.channels.map(() => 0), squares = source.channels.map(() => 0);
  let peak = 0, clippedSamples = 0, monoSquares = 0;
  const count = source.channels.length;
  for (let i = 0; i < source.frames; i++) {
    let mixed = 0;
    for (let ch = 0; ch < count; ch++) {
      const sample = source.channels[ch][i];
      if (!Number.isFinite(sample) || Math.abs(sample) > 1) throw invalidWav();
      sums[ch] += sample; squares[ch] += sample * sample; mixed += sample / count;
      peak = Math.max(peak, Math.abs(sample));
      if (sample <= -1 || sample >= 32767 / 32768) clippedSamples++;
    }
    monoSquares += mixed * mixed;
  }
  const dc = sums.map(sum => sum / source.frames);
  const acRms = Math.sqrt(squares.reduce((sum, square, ch) => sum + Math.max(0, square / source.frames - dc[ch] ** 2), 0) / count);
  const monoMean = dc.reduce((sum, mean) => sum + mean, 0) / count;
  const monoRms = Math.sqrt(Math.max(0, monoSquares / source.frames - monoMean ** 2));
  return { peak, dc, acRms, monoRetention: acRms > 0 ? Math.min(1, monoRms / acRms) : 0, clippedSamples };
}

/** Full-file, opt-in quality copy. Refuse missing signal or saturated samples:
 * attenuation cannot recover clipped waveforms. DC mean removal is bounded,
 * and no unrequested amplification, channel substitution or phase flip occurs.
 * Existing PCM encoder/resampler and canonical signal check remain authoritative. */
export async function prepareStudioQualityAudio(blob: Blob, options: { mono?: boolean; exportRate?: StudioAudioExportRate } = {}, signal?: AbortSignal): Promise<StudioAudioResult & { quality: StudioAudioQualityReport }> {
  signal?.throwIfAborted();
  if ((options.mono !== undefined && typeof options.mono !== 'boolean') ||
      (options.exportRate !== undefined && !STUDIO_AUDIO_EXPORT_RATES.includes(options.exportRate))) throw new Error('Ungültiges Qualitätsprofil.');
  const source = await readStudioPcmWav(blob);
  signal?.throwIfAborted();
  const before = inspectStudioAudioQuality(source);
  if (before.clippedSamples) throw new Error('Vollpegel-Samples erkannt. Abgeschnittene Spitzen lassen sich nicht zuverlässig rekonstruieren.');
  if (before.acRms < .001) throw new Error('Kein ausreichendes wechselndes Audiosignal für eine Qualitätskopie.');
  const mono = options.mono === true && source.channels.length === 2;
  if (mono && before.monoRetention < STUDIO_MONO_RETENTION_LIMIT) throw new Error('Mono-Mix würde das Signal weitgehend auslöschen. Stereo beibehalten; keine automatische Phasenkorrektur.');
  const sampleRate = options.exportRate ?? source.sampleRate;
  const channels = mono || source.channels.length === 1 ? 1 : 2;
  const frames = Math.floor(source.frames * (sampleRate / source.sampleRate));
  const repairs: StudioAudioQualityReport['repairs'][number][] = [];
  const needsDc = before.dc.some(mean => Math.abs(mean) >= STUDIO_DC_LIMIT);
  if (needsDc) repairs.push('dc');
  if (before.peak > PEAK_CEILING + 1 / 32768) repairs.push('headroom');
  if (sampleRate !== source.sampleRate) repairs.push('rate');
  if (mono) repairs.push('mono');
  // The canonical checker also validates every channel's real signal. A valid
  // noncanonical RIFF (e.g. padded metadata) can be re-encoded as plain PCM.
  const canonical = blob.type === 'audio/wav' ? blob : blob.slice(0, blob.size, 'audio/wav');
  const header = new Uint8Array(await canonical.slice(0, 44).arrayBuffer());
  const tag = (offset: number, name: string) => [...name].every((char, i) => header[offset + i] === char.charCodeAt(0));
  const canonicalLayout = canonical.size === 44 + source.frames * source.channels.length * 2 && tag(12, 'fmt ') && tag(36, 'data');
  if (!canonicalLayout) repairs.push('container');
  signal?.throwIfAborted();
  if (!repairs.length) {
    const checked = await inspectGeneratedStudioWav(canonical, { frames, channels, sampleRate });
    signal?.throwIfAborted();
    return { blob: canonical, stats: { ...analyzeStudioAudio(source), ...checked }, sampleRate, channels, frames,
      appliedGainDb: 0, gainLimited: false, quality: { before, after: before, repairs, reused: true } };
  }

  let corrected = source, preGain = 1;
  if (needsDc) {
    const centered = source.channels.map((channel, ch) => Float32Array.from(channel, sample => sample - before.dc[ch]));
    let peak = 0;
    for (const channel of centered) for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
    // renderStudioAudioEdit requires finite, unit-range inputs. Scale all
    // channels equally before its existing peak guard rather than clip them.
    preGain = Math.min(1, 1 / peak);
    if (preGain < 1) for (const channel of centered) for (let i = 0; i < channel.length; i++) channel[i] *= preGain;
    corrected = { ...source, channels: centered };
  }
  signal?.throwIfAborted();
  const rendered = await renderStudioAudioEdit(corrected, { ...defaultStudioAudioEdit(corrected), mono, exportRate: options.exportRate }, signal);
  const decoded = await readStudioPcmWav(rendered.blob);
  signal?.throwIfAborted();
  const after = inspectStudioAudioQuality(decoded);
  if (decoded.frames !== frames || decoded.sampleRate !== sampleRate || decoded.channels.length !== channels || after.clippedSamples ||
      after.peak > PEAK_CEILING + 1 / 32768 || after.acRms < .001 || after.dc.some(mean => Math.abs(mean) >= STUDIO_DC_LIMIT + 2 / 32768)) {
    throw new Error('Qualitätskopie hat die erneute Signal- oder Formatprüfung nicht bestanden. Original bleibt erhalten.');
  }
  if ((rendered.gainLimited || preGain < 1) && !repairs.includes('headroom')) repairs.push('headroom');
  return { ...rendered, appliedGainDb: rendered.appliedGainDb + audioGainToDb(preGain), gainLimited: rendered.gainLimited || preGain < 1,
    quality: { before, after, repairs, reused: false } };
}
