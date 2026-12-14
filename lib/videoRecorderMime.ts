const AVC_HINT = /^(?:avc[13](?:\.[0-9a-f]{6})?|h264)$/;
const AAC_HINT = /^(?:mp4a(?:\.40(?:\.2)?)?|aac)$/;
function codecParameters(mime: string): string[][] {
  return Array.from(mime.toLowerCase().matchAll(/(?:^|;)\s*codecs\s*=\s*(?:"([^"]*)"|([^;]*))/g), match =>
    (match[1] ?? match[2]).split(',').map(codec => codec.trim()).filter(Boolean));
}

/** A constructor hint is not a byte-level codec proof. Missing hints keep
 * the local AAC repair option available when the browser has a decoder. */
export function hasExplicitAacHint(mimeType: string): boolean {
  if (mimeType.split(';', 1)[0].trim().toLowerCase() !== 'video/mp4') return false;
  const params = codecParameters(mimeType);
  return params.length === 1 && params[0].filter(codec => AAC_HINT.test(codec)).length === 1 &&
    getRecordingMimeError(mimeType, true) === null;
}

/** MIME hints can reject known incompatibilities early, but never prove MP4 bytes valid. */
export function getRecordingMimeError(mimeType: string, requireMp4: boolean, allowOpusAudio = false): string | null {
  const mime = mimeType.trim().toLowerCase();
  if (!mime) return null; // Some Safari versions disclose the MIME only after recording.
  const container = mime.split(';', 1)[0].trim();
  if (requireMp4 && container !== 'video/mp4') {
    return 'Dieser Browser stellt keinen MP4-Export bereit. Bitte ZERO in Safari öffnen.';
  }
  if (container !== 'video/mp4') return null;
  const params = codecParameters(mime);
  if (!params.length) return null;
  const codecs = params[0];
  if (params.length !== 1 || codecs.filter(codec => AVC_HINT.test(codec)).length > 1 ||
      codecs.filter(codec => AAC_HINT.test(codec) || codec === 'opus').length > 1) {
    return 'Der Browser meldet mehrdeutige MP4-Codecs. ZERO benötigt genau einen H.264-Videocodec und höchstens einen Audiocodec.';
  }
  // The byte-level validator accepts only AVC sample entries and AAC-LC.
  // Incomplete/omitted hints stay undecided until the final MP4 validation.
  const unsupported = codecs.find(codec => !(allowOpusAudio && codec === 'opus') && !AVC_HINT.test(codec) && !AAC_HINT.test(codec));
  return unsupported
    ? `Der Browser meldet den MP4-Codec „${unsupported.slice(0, 80)}“. ZERO benötigt H.264 (AVC) und bei Ton AAC-LC. Bitte ZERO in einem kompatiblen Safari-Browser öffnen.`
    : null;
}

/** Level 3.0 is too small for 720p/1080p. Offer dimension-appropriate AVC hints first. */
export function videoRecorderMimeCandidates(width: number, height: number, fps: number, hasAudio: boolean, requireMp4: boolean): string[] {
  if (![width, height, fps].every(value => Number.isFinite(value) && value > 0)) throw new RangeError('Ungültiges Videoformat.');
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const level = macroblocks <= 3600 && macroblocks * fps <= 108000 ? '1F' : '28';
  const avc = ['avc1.42E0' + level, 'avc1.4D40' + level, 'avc1'];
  const mp4 = avc.map(codec => 'video/mp4;codecs=' + codec + (hasAudio ? ',mp4a.40.2' : ''));
  if (requireMp4) return [...mp4, 'video/mp4'];
  const webm = ['vp9', 'vp8'].map(codec => 'video/webm;codecs=' + codec + (hasAudio ? ',opus' : ''));
  // A generic MP4 hint may disclose an incompatible codec only after start.
  // When WebM is allowed, prefer an explicitly supported capture profile.
  return [...mp4, ...webm, 'video/mp4', 'video/webm'];
}

/** Reject a known incompatible constructor result before recording; try the remaining candidates. */
export function chooseVideoRecorder<T extends { mimeType: string }>(
  candidates: readonly string[],
  probe: ((mime: string) => boolean) | undefined,
  construct: (mime?: string) => T,
  requireMp4: boolean,
  options: { useDefault?: boolean; allowOpusAudio?: boolean } = {},
): { recorder: T; mimeType: string } {
  let lastError: unknown;
  let codecError: string | null = null;
  for (const candidate of options.useDefault === false ? candidates : [...candidates, undefined]) {
    if (candidate !== undefined) {
      try { if (!probe?.(candidate)) continue; }
      catch { continue; }
    }
    try {
      const recorder = construct(candidate);
      const mimeType = recorder.mimeType || candidate || '';
      const incompatible = getRecordingMimeError(mimeType, requireMp4, options.allowOpusAudio);
      if (incompatible) { codecError = incompatible; continue; }
      return { recorder, mimeType };
    } catch (error) { lastError = error; }
  }
  throw new Error(codecError ?? ('ZERO konnte keinen kompatiblen Videoexport starten. ' + (lastError instanceof Error ? lastError.message : 'Bitte ZERO in Safari öffnen.')));
}
