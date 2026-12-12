// Strict check for our own canonical 44-byte PCM16 WAV encoder. This is not a
// general-purpose WAV importer and does not relax provider audio restrictions.
export async function inspectGeneratedStudioWav(blob: Blob, expected: {
  frames: number; channels: 1 | 2; sampleRate: number;
}): Promise<{ peak: number; rms: number; durationSec: number }> {
  if (blob.type !== 'audio/wav' || blob.size !== 44 + expected.frames * expected.channels * 2 || blob.size > 44 + 48000 * 60 * 4) throw new Error('Lokale WAV-Datei konnte technisch nicht bestätigt werden.');
  return inspectGeneratedStudioWavBytes(new Uint8Array(await blob.arrayBuffer()), expected);
}

/** Same strict PCM validation for server-side persisted result bytes. */
export function inspectGeneratedStudioWavBytes(data: Uint8Array, expected: {
  frames: number; channels: 1 | 2; sampleRate: number;
}): { peak: number; rms: number; durationSec: number } {
  const { frames, channels, sampleRate } = expected;
  const bytes = frames * channels * 2;
  const fail = () => new Error('Lokale WAV-Datei konnte technisch nicht bestätigt werden.');
  if (!Number.isSafeInteger(frames) || frames < 1 || (channels !== 1 && channels !== 2) ||
      !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000 ||
      frames > sampleRate * 60 || data.byteLength !== 44 + bytes) throw fail();
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (offset: number, value: string) => [...value].every((c, i) => v.getUint8(offset + i) === c.charCodeAt(0));
  if (!tag(0, 'RIFF') || !tag(8, 'WAVE') || !tag(12, 'fmt ') || !tag(36, 'data') ||
      v.getUint32(4, true) !== 36 + bytes || v.getUint32(16, true) !== 16 ||
      v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== channels ||
      v.getUint32(24, true) !== sampleRate || v.getUint32(28, true) !== sampleRate * channels * 2 ||
      v.getUint16(32, true) !== channels * 2 || v.getUint16(34, true) !== 16 || v.getUint32(40, true) !== bytes) throw fail();
  let peak = 0;
  let squares = 0;
  const minimumActive = Math.min(frames, Math.ceil(sampleRate * .02));
  for (let channel = 0; channel < channels; channel++) {
    let min = Infinity, max = -Infinity, active = 0;
    for (let frame = 0; frame < frames; frame++) {
      const sample = v.getInt16(44 + (frame * channels + channel) * 2, true);
      if (sample === -32768 || sample === 32767) throw new Error('Lokale WAV-Datei enthält abgeschnittene Signalspitzen.');
      min = Math.min(min, sample); max = Math.max(max, sample);
      const normalized = sample / 32768;
      peak = Math.max(peak, Math.abs(normalized));
      squares += normalized * normalized;
      if (Math.abs(sample) >= 32) active++;
    }
    if (active < minimumActive || max - min < 64) throw new Error('Lokale WAV-Datei enthält kein ausreichendes wechselndes Signal.');
  }
  return { peak, rms: Math.sqrt(squares / (frames * channels)), durationSec: frames / sampleRate };
}
