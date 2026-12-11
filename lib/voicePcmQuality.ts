export class InvalidVoicePcmError extends Error {}

export interface PcmQuality {
  peak: number;
  nearFullScaleFraction: number;
  gain: number;
}

/** Inspect decoded PCM without copying. Attenuate peaks, never boost quiet speech.
 * Near-full-scale samples are a warning, not proof of audible clipping. */
export function inspectVoicePcm(channels: readonly Float32Array[], start = 0, end = channels[0]?.length ?? 0): PcmQuality {
  if (!channels.length || channels.length > 8 || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || channels.some(channel => channel.length !== channels[0].length || end > channel.length)) {
    throw new InvalidVoicePcmError('Ungültiges PCM-Sprechsignal.');
  }
  let peak = 0, nearFullScale = 0;
  for (const channel of channels) {
    for (let i = start; i < end; i++) {
      const sample = channel[i];
      if (!Number.isFinite(sample)) throw new InvalidVoicePcmError('Sprecheraufnahme enthält ungültige PCM-Werte.');
      const magnitude = Math.abs(sample);
      peak = Math.max(peak, magnitude);
      if (magnitude >= 0.999) nearFullScale++;
    }
  }
  return { peak, nearFullScaleFraction: nearFullScale / ((end - start) * channels.length), gain: peak > 0.98 ? 0.98 / peak : 1 };
}

export function inspectVoiceBuffer(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'getChannelData'>): PcmQuality {
  if (!Number.isInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 8) throw new InvalidVoicePcmError('Ungültige PCM-Kanalzahl.');
  return inspectVoicePcm(Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)), 0, buffer.length);
}

/** Only a confirmed invalid PCM signal permits replacing a stored recording.
 * Unexpected decoder/host failures must propagate without new synthesis. */
export function hasValidVoicePcm(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'getChannelData'>): boolean {
  try { inspectVoiceBuffer(buffer); return true; }
  catch (error) { if (error instanceof InvalidVoicePcmError) return false; throw error; }
}
