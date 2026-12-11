import { statsToAdjust } from './vendor/hyperframes/mediaGradeStats.ts';
import { compileHfColorCurve } from './vendor/hyperframes/colorGradingCurves.ts';

// Display-RGB luminance proxy, not camera/HDR metadata or calibrated exposure.
export function gradeImagePixels(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 2048 || height > 2048 || data.length !== width * height * 4) {
    throw new Error('Ungültige Bildgröße für lokale Farbkorrektur.');
  }
  const nx = Math.min(width, 64), ny = Math.min(height, 64);
  const histogram = new Uint32Array(256);
  let count = 0, sum = 0;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const i = 4 * (Math.floor((y + 0.5) * height / ny) * width + Math.floor((x + 0.5) * width / nx));
      if (data[i + 3] < 250) continue;
      const luma = Math.round(16 + 219 * (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255);
      histogram[luma]++; count++; sum += luma;
    }
  }
  if (count < 64 || count < nx * ny / 2) return false;
  const percentile = (q: number) => {
    const rank = Math.max(1, Math.ceil(count * q));
    let total = 0;
    for (let i = 0; i < 256; i++) { total += histogram[i]; if (total >= rank) return i; }
    return 255;
  };
  const low = percentile(0.1), high = percentile(0.9);
  // Avoid guessing about silhouettes, clipped or near-uniform artwork.
  if (high - low < 12 || low <= 18 || high >= 233) return false;
  const { adjust } = statsToAdjust({ yMin: percentile(0), yLow: low, yAvg: sum / count,
    yHigh: high, yMax: percentile(1), uAvg: 128, vAvg: 128 });
  const exposure = Math.max(-0.18, Math.min(0.18, adjust.exposure));
  const contrast = exposure === 0 ? Math.max(0, Math.min(0.10, adjust.contrast)) : 0;
  if (exposure === 0 && contrast === 0) return false;
  const curve = compileHfColorCurve([0, .25, .5, .75, 1].map(x => [x,
    x + (2 ** exposure - 1) * x * (1 - x) + contrast * (x - .5) * 4 * x * (1 - x)] as const), 256);
  const lut = Uint8ClampedArray.from(curve, x => x * 255);
  let changed = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) continue;
    for (let c = 0; c < 3; c++) {
      const value = lut[data[i + c]];
      if (value !== data[i + c]) { data[i + c] = value; changed = true; }
    }
  }
  return changed;
}
