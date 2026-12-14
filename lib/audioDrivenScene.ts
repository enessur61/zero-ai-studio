import { LTX_SCENE_MAX_SECONDS, LTX_SCENE_MIN_SECONDS } from '../src/zero/core/mediaContracts.ts';
import { audioBufferToWavBlob } from './localAudioSynth.ts';
import { assertCompleteVoiceTiming, fitDecodedVoiceTiming, hasUsableVoiceSignal } from './videoAudioMix.ts';
import { fitVoiceAudioBuffer } from './fitVoiceAudioBuffer.ts';
import { assertZeroGpuPcmWav } from './zeroGpuContracts.ts';
import { inspectVoiceBuffer, inspectVoicePcm } from './voicePcmQuality.ts';
import { audioDrivenSceneFormat, assertAudioDrivenPcmClock } from './directorVoiceTools.ts';

/** Prepare the same fitted PCM used by the local film renderer, padded (never
 * cut) to cover the full planned shot. The provider receives only a WAV, not
 * account credentials or the rest of the episode. */
export async function buildAudioDrivenSceneWav(
  context: Pick<BaseAudioContext, 'createBuffer'>,
  input: AudioBuffer,
  frameDurationSec: number,
  clipDurationSec: number,
  signal?: AbortSignal,
  preserveCastClock = false,
): Promise<Blob> {
  signal?.throwIfAborted();
  const { rate, channels, length } = audioDrivenSceneFormat(input, frameDurationSec, clipDurationSec);
  assertAudioDrivenPcmClock(input);
  inspectVoiceBuffer(input);
  const fit = fitDecodedVoiceTiming(input, frameDurationSec, 0, frameDurationSec, preserveCastClock);
  assertCompleteVoiceTiming(fit, true, 'LTX Audio');
  if (!hasUsableVoiceSignal(input, fit)) throw new Error('LTX Audio: keine hörbare Sprache.');
  const fitted = fitVoiceAudioBuffer(context, input, fit, signal);
  if (fitted.timing.playbackRate !== 1) throw new Error('LTX Audio: Zeitabgleich konnte nicht verlustfrei vorbereitet werden.');
  if (fitted.buffer !== input) {
    assertAudioDrivenPcmClock(fitted.buffer);
    if (fitted.buffer.sampleRate !== rate || fitted.buffer.numberOfChannels !== channels ||
        fitted.buffer.length !== Math.floor(fit.durationSec * rate)) throw new Error('LTX Audio: komprimierter Sampletakt stimmt nicht überein.');
  }
  const output = context.createBuffer(channels, length, rate);
  if (output.sampleRate !== rate || output.length !== length || output.numberOfChannels !== channels) throw new Error('LTX Audio: Ausgabe-Sampletakt stimmt nicht überein.');
  assertAudioDrivenPcmClock(output);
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
