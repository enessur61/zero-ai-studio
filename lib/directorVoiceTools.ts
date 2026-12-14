import { hasAudioDataUrl, LTX_SCENE_MIN_SECONDS, LTX_SCENE_MAX_SECONDS } from '../src/zero/core/mediaContracts.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText, type SceneSpeech } from './sceneSpeech.ts';
import { verifyCastTimeline, type CastTimeline } from './castTimeline.mjs';
import { fitDecodedVoiceTiming, hasUsableVoiceSignal, assertCompleteVoiceTiming } from './videoAudioMix.ts';
import { inspectVoiceBuffer } from './voicePcmQuality.ts';
import type { VideoFramePlanEntry } from './videoFramePlan.ts';

// A production-local, context-bound working set. AudioBuffer is read-only to
// the consumer. Count the inline key as well as decoded PCM against the budget.
const MAX_DECODE_BYTES = 8 * 1024 * 1024;
const MAX_DECODE_ENTRIES = 4;
export function createProductionVoiceDecoder(decode: (url: string, signal?: AbortSignal) => Promise<AudioBuffer>) {
  const cache = new Map<string, { buffer: AudioBuffer; bytes: number }>();
  let bytes = 0, epoch = 0;
  const clear = () => { cache.clear(); bytes = 0; epoch++; };
  return {
    clear,
    async decode(url: string, signal?: AbortSignal): Promise<AudioBuffer> {
      signal?.throwIfAborted();
      const entry = cache.get(url);
      if (entry) {
        cache.delete(url); cache.set(url, entry);
        return entry.buffer;
      }
      const started = epoch;
      const buffer = await decode(url, signal);
      signal?.throwIfAborted();
      // Do not retain externally loaded, mutable resources, failed decodes,
      // oversized PCM or anything that completed after the cache was cleared.
      const size = buffer.length * buffer.numberOfChannels * 4 + url.length * 2;
      if (started === epoch && Number.isSafeInteger(size) && size > 0 && size <= MAX_DECODE_BYTES &&
          Number.isSafeInteger(buffer.length) && buffer.length > 0 &&
          Number.isInteger(buffer.numberOfChannels) && buffer.numberOfChannels > 0 && buffer.numberOfChannels <= 8 &&
          hasAudioDataUrl(url)) {
        const existing = cache.get(url);
        if (existing) { cache.delete(url); bytes -= existing.bytes; }
        while (cache.size && (cache.size >= MAX_DECODE_ENTRIES || bytes + size > MAX_DECODE_BYTES)) {
          const oldest = cache.keys().next().value!;
          bytes -= cache.get(oldest)!.bytes;
          cache.delete(oldest);
        }
        cache.set(url, { buffer, bytes: size }); bytes += size;
      }
      return buffer;
    },
  };
}

/** The route predicate is shared by the Video Director and audio preflight.
 * It grants no provider consent and does not establish model availability. */
export function directorAudioAllowed(input: { audioAnimationExcluded?: boolean; sendClipReferences: boolean; sendAudioReferences: boolean; useVoice: boolean }): boolean {
  return !input.audioAnimationExcluded && input.sendClipReferences && input.sendAudioReferences && input.useVoice;
}

/** Shared deterministic format constraints for planning and WAV construction. */
export function audioDrivenSceneFormat(input: Pick<AudioBuffer, 'sampleRate' | 'numberOfChannels'>, frameDurationSec: number, clipDurationSec: number) {
  const duration = Math.max(frameDurationSec, clipDurationSec, LTX_SCENE_MIN_SECONDS);
  const rate = input.sampleRate, channels = input.numberOfChannels;
  if (!Number.isFinite(frameDurationSec) || frameDurationSec <= 0 ||
      !Number.isFinite(clipDurationSec) || clipDurationSec <= 0 || duration > LTX_SCENE_MAX_SECONDS ||
      !Number.isInteger(rate) || rate < 8000 || rate > 48000 ||
      !Number.isInteger(channels) || channels < 1 || channels > 2) throw new Error('LTX Audio: ungültige Szenenlänge oder PCM-Format.');
  const length = Math.ceil(duration * rate);
  if (44 + length * channels * 2 > 2 * 1024 * 1024) throw new Error('LTX Audio: Szenen-WAV überschreitet 2 MiB.');
  return { rate, channels, length };
}

/** Native decoders may resample; metadata must still describe the entire
 * actual PCM buffer. Validate before preparing or allocating a reference. */
export function assertAudioDrivenPcmClock(input: AudioBuffer): void {
  const { sampleRate, length, numberOfChannels, duration } = input;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000 ||
      !Number.isSafeInteger(length) || length < 1 || !Number.isFinite(duration) || duration <= 0 ||
      Math.abs(duration * sampleRate - length) > 0.5 ||
      !Number.isInteger(numberOfChannels) || numberOfChannels < 1 || numberOfChannels > 2 ||
      Array.from({ length: numberOfChannels }, (_, i) => input.getChannelData(i)).some(pcm => pcm.length !== length)) {
    throw new Error('LTX Audio: ungültiger PCM-Sampletakt.');
  }
}

type RoleMixScene = SceneSpeech & { audioDataUrl?: string; title: string; voiceover?: {
  modelId: string; sourceText: string; castSignature?: string; castTimeline?: unknown;
} };

/** A verified timeline must describe audible, distinct intervals of the actual
 * decoded PCM, not just an audible scene. Use inward-rounded source boundaries
 * after decoder resampling; never count a neighbouring speaker's samples.
 * This is a technical signal check, not speech recognition or lip-sync proof. */
export async function reviewVerifiedRoleMix(scene: RoleMixScene, decoded: AudioBuffer, signal?: AbortSignal): Promise<CastTimeline | undefined> {
  signal?.throwIfAborted();
  const voice = scene.voiceover;
  // Historical mixes without a role clock keep their ordinary audio path.
  if (voice?.castTimeline === undefined) return undefined;
  const turns = scene.speechTurns;
  if (!turns?.length || !scene.audioDataUrl || voice.modelId !== CAST_VOICE_MODEL ||
      voice.castSignature !== castSpeechSignature(turns) || voice.sourceText !== sceneSpeechText(scene)) {
    throw new Error(`Rollenidentität für „${scene.title}“ nicht bestätigt.`);
  }
  const clock = await verifyCastTimeline(voice.castTimeline, turns, scene.audioDataUrl, decoded);
  signal?.throwIfAborted();
  if (!clock || !Number.isInteger(decoded.sampleRate) || decoded.sampleRate > 192000 ||
      !Number.isSafeInteger(decoded.length) || decoded.length < 1 ||
      Math.abs(decoded.length / decoded.sampleRate - decoded.duration) > 1 / decoded.sampleRate ||
      (decoded.sampleRate === clock.sampleRate && decoded.length !== clock.totalSamples)) {
    throw new Error(`Rollenzeitdaten für „${scene.title}“ nicht bestätigt.`);
  }
  const pcm = decoded.getChannelData(0);
  if (pcm.length !== decoded.length) throw new Error('Ungültiger Rollen-Audiopuffer.');
  const ratio = decoded.sampleRate / clock.sampleRate;
  // Canonical role mixes are written with digital silence between turns. At
  // the exact source rate, contradicting signal cannot establish role timing.
  // Resampled boundaries may ring, so only check finite PCM there.
  let previousEnd = 0;
  const reviewGap = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      if ((i & 65535) === 0) signal?.throwIfAborted();
      const sample = pcm[i];
      if (!Number.isFinite(sample)) throw new Error('Rollenaufnahme enthält ungültige PCM-Werte.');
      if (ratio === 1 && Math.abs(sample) > 0.001) throw new Error(`„${scene.title}“: Rollenpause enthält unerwartetes Audiosignal. Keine automatische Neuerzeugung.`);
    }
  };
  for (const [index, span] of clock.spans.entries()) {
    signal?.throwIfAborted();
    const start = Math.ceil(span.startSample * ratio), end = Math.min(pcm.length, Math.floor(span.endSample * ratio));
    reviewGap(previousEnd, Math.min(start, pcm.length));
    let active = 0, min = Infinity, max = -Infinity;
    for (let i = start; i < end; i++) {
      if ((i & 65535) === 0) signal?.throwIfAborted();
      const sample = pcm[i];
      if (!Number.isFinite(sample)) throw new Error('Rollenaufnahme enthält ungültige PCM-Werte.');
      if (Math.abs(sample) < 0.001) continue;
      active++; min = Math.min(min, sample); max = Math.max(max, sample);
    }
    previousEnd = end;
    if (active < Math.ceil(decoded.sampleRate * 0.02) || max - min < 0.002) {
      throw new Error(`„${scene.title}“: Rollenaufnahme ${index + 1} (${span.speakerId}) enthält kein bestätigtes Sprachsignal. Keine automatische Neuerzeugung.`);
    }
  }
  reviewGap(previousEnd, pcm.length);
  signal?.throwIfAborted();
  return clock;
}

/** Review the entire saved audio timeline before requesting any new clips.
 * Keep per-scene timing checks even when the underlying recording is shared. */
export async function reviewDirectorVoiceTimeline<T extends RoleMixScene>(
  scenes: readonly T[], framePlan: readonly VideoFramePlanEntry[],
  decode: (url: string, signal: AbortSignal | undefined, scene: T) => Promise<AudioBuffer>,
  audioClipDuration: (scene: T) => number | undefined, signal?: AbortSignal,
  reviewAudioDriven?: (scene: T, decoded: AudioBuffer, frameDurationSec: number, clipDurationSec: number, signal?: AbortSignal) => Promise<void>,
): Promise<ReadonlyMap<T, CastTimeline>> {
  signal?.throwIfAborted();
  const clocks = new Map<T, CastTimeline>();
  if (framePlan.length !== scenes.length) throw new Error('Sprach-Timeline kann nicht geprüft werden.');
  const total = framePlan.reduce((sum, frame) => sum + frame.durationSec, 0);
  for (const [index, scene] of scenes.entries()) {
    signal?.throwIfAborted();
    if (!sceneSpeechText(scene)) continue;
    if (!scene.audioDataUrl) throw new Error(`Sprecheraufnahme für „${scene.title}“ fehlt.`);
    const frame = framePlan[index];
    const decoded = await decode(scene.audioDataUrl, signal, scene);
    signal?.throwIfAborted();
    inspectVoiceBuffer(decoded);
    const fit = fitDecodedVoiceTiming(decoded, total, frame.startSec, frame.durationSec);
    if (!hasUsableVoiceSignal(decoded, fit)) throw new Error(`„${scene.title}“: kein hörbares Sprachsignal.`);
    assertCompleteVoiceTiming(fit, true, scene.title);
    const duration = audioClipDuration(scene);
    if (duration !== undefined) {
      audioDrivenSceneFormat(decoded, frame.durationSec, duration);
      assertAudioDrivenPcmClock(decoded);
      await reviewAudioDriven?.(scene, decoded, frame.durationSec, duration, signal);
    }
    const clock = await reviewVerifiedRoleMix(scene, decoded, signal);
    if (clock) clocks.set(scene, clock);
  }
  signal?.throwIfAborted();
  return clocks;
}
