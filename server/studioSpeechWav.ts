import { inspectGeneratedStudioWavBytes } from '../lib/studioWavQuality.ts';
import { MAX_STUDIO_MODEL_SPEECH_BYTES } from '../src/zero/studio/projectModelCommand.ts';

/** Only canonical PCM16, bounded and audible. Never normalize or silently
 * replace the original provider bytes. Other WAV layouts stay unconfirmed. */
export function inspectStudioSpeechWav(encoded: string) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(MAX_STUDIO_MODEL_SPEECH_BYTES / 3) * 4 || encoded.length % 4) throw new Error('Sprachaufnahme zu groß oder ungültig.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 44 || bytes.length > MAX_STUDIO_MODEL_SPEECH_BYTES || bytes.toString('base64') !== encoded) throw new Error('Sprachaufnahme ungültig.');
  const channels = bytes.readUInt16LE(22), sampleRate = bytes.readUInt32LE(24);
  if (channels !== 1 && channels !== 2) throw new Error('Unbekannte Sprachkanäle.');
  const frames = (bytes.length - 44) / (channels * 2);
  if (frames < Math.ceil(sampleRate * .05)) throw new Error('Sprachaufnahme zu kurz.');
  const quality = inspectGeneratedStudioWavBytes(bytes, { channels, sampleRate, frames });
  return { ...quality, sampleRate, channels };
}
