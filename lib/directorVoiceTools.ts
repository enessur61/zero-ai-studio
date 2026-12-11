import { hasAudioDataUrl, LTX_SCENE_MIN_SECONDS, LTX_SCENE_MAX_SECONDS } from '../src/zero/core/mediaContracts.ts';
import { sceneSpeechText, type SceneSpeech } from './sceneSpeech.ts';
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

/** Review the entire saved audio timeline before requesting any new clips.
 * Keep per-scene timing checks even when the underlying recording is shared. */
export async function reviewDirectorVoiceTimeline<T extends SceneSpeech & { title: string; audioDataUrl?: string }>(
  scenes: readonly T[], framePlan: readonly VideoFramePlanEntry[],
  decode: (url: string, signal: AbortSignal | undefined, scene: T) => Promise<AudioBuffer>,
  audioClipDuration: (scene: T) => number | undefined, signal?: AbortSignal,
  reviewAudioDriven?: (scene: T, decoded: AudioBuffer, frameDurationSec: number, clipDurationSec: number, signal?: AbortSignal) => Promise<void>,
): Promise<void> {
  signal?.throwIfAborted();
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
      await reviewAudioDriven?.(scene, decoded, frame.durationSec, duration, signal);
    }
  }
  signal?.throwIfAborted();
}
