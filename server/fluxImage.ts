/** Inspect FLUX's documented JPEG payload without claiming a full image decode. */
export function inspectFluxJpeg(value: unknown): { imageDataUrl: string; width: number; height: number } {
  const invalid = () => new Error('Cloudflare FLUX hat kein gültiges JPEG-Bild zurückgegeben.');
  const maxBytes = 12 * 1024 * 1024;
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw invalid();
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 16 || bytes.length > maxBytes || bytes.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '') ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw invalid();
  let width = 0;
  let height = 0;
  let offset = 2;
  while (offset < bytes.length - 2) {
    if (bytes[offset++] !== 0xff) throw invalid();
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0 || marker === 0xd8 || marker === 0xd9 || offset + 2 > bytes.length - 2) throw invalid();
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length - 2) throw invalid();
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (width || length < 11) throw invalid();
      height = bytes.readUInt16BE(offset + 3);
      width = bytes.readUInt16BE(offset + 5);
      const components = bytes[offset + 7];
      if (!width || !height || !components || length !== 8 + 3 * components) throw invalid();
    }
    if (marker === 0xda) {
      if (!width || !height || length < 6 || offset + length >= bytes.length - 2) throw invalid();
      return { imageDataUrl: `data:image/jpeg;base64,${value}`, width, height };
    }
    offset += length;
  }
  throw invalid();
}
