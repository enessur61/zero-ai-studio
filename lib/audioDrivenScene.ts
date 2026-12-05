import { LTX_SCENE_MAX_SECONDS, LTX_SCENE_MIN_SECONDS } from '../src/zero/core/mediaContracts.ts';
import { audioBufferToWavBlob } from './localAudioSynth.ts';
import { assertCompleteVoiceTiming, fitDecodedVoiceTiming, hasUsableVoiceSignal } from './videoAudioMix.ts';
import { fitVoiceAudioBuffer } from './fitVoiceAudioBuffer.ts';
import { assertZeroGpuPcmWav } from './zeroGpuContracts.ts';
import { inspectVoiceBuffer, inspectVoicePcm } from './voicePcmQuality.ts';

/** Prepare the same fitted PCM used by the local film renderer, padded (never
 * cut) to cover the full planned shot. The provider receives only a WAV, not
 * account credentials or the rest of the episode. */
export async function buildAudioDrivenSceneWav(
  context: Pick<BaseAudioContext, 'createBuffer'>,
  input: AudioBuffer,
  frameDurationSec: number,
  clipDurationSec: number,
  signal?: AbortSignal,
): Promise<Blob> {
  signal?.throwIfAborted();
  const duration = Math.max(frameDurationSec, clipDurationSec, LTX_SCENE_MIN_SECONDS);
  const rate = input.sampleRate;
  const channels = input.numberOfChannels;
  if (!Number.isFinite(frameDurationSec) || frameDurationSec <= 0 ||
      !Number.isFinite(clipDurationSec) || clipDurationSec <= 0 || duration > LTX_SCENE_MAX_SECONDS ||
      !Number.isInteger(rate) || rate < 8000 || rate > 48000 ||
      !Number.isInteger(channels) || channels < 1 || channels > 2) throw new Error('LTX Audio: ungültige Szenenlänge oder PCM-Format.');
  inspectVoiceBuffer(input);
  const fit = fitDecodedVoiceTiming(input, frameDurationSec, 0, frameDurationSec);
  assertCompleteVoiceTiming(fit, true, 'LTX Audio');
  if (!hasUsableVoiceSignal(input, fit)) throw new Error('LTX Audio: keine hörbare Sprache.');
  const fitted = fitVoiceAudioBuffer(context, input, fit, signal);
  if (fitted.timing.playbackRate !== 1) throw new Error('LTX Audio: Zeitabgleich konnte nicht verlustfrei vorbereitet werden.');
  const length = Math.ceil(duration * rate);
  if (44 + length * channels * 2 > 2 * 1024 * 1024) throw new Error('LTX Audio: Szenen-WAV überschreitet 2 MiB.');
  const output = context.createBuffer(channels, length, rate);
  const start = Math.floor((fitted.timing.sourceOffsetSec ?? 0) * rate);
  const count = Math.min(fitted.buffer.length - start, Math.round(fitted.timing.sourceDurationSec * rate));
  if (count < 1 || count > length) throw new Error('LTX Audio: vollständige Sprache passt nicht in den Clip.');
  const quality = inspectVoicePcm(Array.from({ length: channels }, (_, channel) => fitted.buffer.getChannelData(channel)), start, start + count);
  for (let channel = 0; channel < channels; channel++) {
    signal?.throwIfAborted();
    const samples = output.getChannelData(channel);
    samples.set(fitted.buffer.getChannelData(channel).subarray(start, start + count));
    if (quality.gain < 1) for (let index = 0; index < count; index++) samples[index] *= quality.gain;
  }
  const wav = audioBufferToWavBlob(output);
  await assertZeroGpuPcmWav(wav, LTX_SCENE_MAX_SECONDS, 'LTX Audio: vollständige hörbare Szenen-WAV fehlt.', true, LTX_SCENE_MIN_SECONDS);
  signal?.throwIfAborted();
  return wav;
}
