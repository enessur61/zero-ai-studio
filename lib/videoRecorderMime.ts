/** MIME hints can reject known incompatibilities early, but never prove MP4 bytes valid. */
export function getRecordingMimeError(mimeType: string, requireMp4: boolean): string | null {
  const mime = mimeType.trim().toLowerCase();
  if (!mime) return null; // Some Safari versions disclose the MIME only after recording.
  const container = mime.split(';', 1)[0].trim();
  if (requireMp4 && container !== 'video/mp4') {
    return 'Dieser Browser stellt keinen MP4-Export bereit. Bitte ZERO in Safari öffnen.';
  }
  if (container !== 'video/mp4') return null;
  const match = /(?:^|;)\s*codecs\s*=\s*(?:"([^"]*)"|([^;]*))/i.exec(mime);
  if (!match) return null;
  const codecs = (match[1] ?? match[2]).split(',').map(codec => codec.trim()).filter(Boolean);
  // The byte-level validator accepts only AVC sample entries and AAC-LC.
  // Incomplete/omitted hints stay undecided until the final MP4 validation.
  const unsupported = codecs.find(codec => !/^(?:avc[13](?:\.[0-9a-f]{6})?|h264|mp4a(?:\.40(?:\.2)?)?|aac)$/.test(codec));
  return unsupported
    ? `Der Browser meldet den MP4-Codec „${unsupported.slice(0, 80)}“. ZERO benötigt H.264 (AVC) und bei Ton AAC-LC. Bitte ZERO in einem kompatiblen Safari-Browser öffnen.`
    : null;
}
