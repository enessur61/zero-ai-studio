// The optional server conversion is deliberately smaller than the native 20-minute exporter.
export const CPU_MP4_MAX_INPUT_BYTES = 32 * 1024 * 1024;
export const CPU_MP4_MAX_DURATION_SEC = 120;
export function cpuMp4Duration(value: number): number {
  if (!Number.isFinite(value) || value <= 0 || value > CPU_MP4_MAX_DURATION_SEC) {
    throw new RangeError('CPU-MP4-Konvertierung unterstützt maximal 120 Sekunden.');
  }
  return value;
}
