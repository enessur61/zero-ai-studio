// Original HyperFrames source excerpts, Apache-2.0.
// Revision f5b57c46a5a8514ab4d3a26066c535a6865afd0e; packages/core/src/mediaGradeAnalyzer.ts
// Blob ab0d7815a2931debae70cd6b2bdec1b966806ff8. Full license: docs/licenses/hyperframes-APACHE-2.0.txt.
// ZERO: retain pure stats-to-adjust rules only; no FFmpeg or subprocess dependencies.
export interface MediaGradeAdjust {
  exposure: number;
  contrast: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
}

export interface MediaTreatmentMeasurements {
  frames: number;
  yMin: number;
  yLow: number;
  yAvg: number;
  yHigh: number;
  yMax: number;
  uAvg: number;
  vAvg: number;
  satAvg: number;
  shadowClipRisk: number;
  highlightClipRisk: number;
}

export interface MediaTreatmentAnalysis {
  adjust: MediaGradeAdjust;
  measured: MediaTreatmentMeasurements;
  source: {
    colorSpace: string;
    transfer: string;
    primaries: string;
    pixelFormat: string;
    hdr: boolean;
    log: "unknown";
  };
  diagnosis: string[];
  warnings: string[];
}

type AdjustKey = keyof MediaGradeAdjust;
type NumericStats = Readonly<Record<string, number | undefined>>;

const ADJUST_LIMITS: Record<AdjustKey, { min: number; max: number }> = {
  exposure: { min: -2, max: 2 },
  contrast: { min: -1, max: 1 },
  whites: { min: -1, max: 1 },
  blacks: { min: -1, max: 1 },
  temperature: { min: -1, max: 1 },
  tint: { min: -1, max: 1 },
};

function clamp(value: number, key: AdjustKey): number {
  const limit = ADJUST_LIMITS[key];
  if (!Number.isFinite(value)) return 0;
  return Math.min(limit.max, Math.max(limit.min, value));
}

function round(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function suggestedExposure(normalizedAverage: number, yLow: number, yHigh: number): number {
  if (normalizedAverage < 0.28 && yHigh / 255 < 0.65) {
    return clamp((0.32 - normalizedAverage) * 1.2, "exposure");
  }
  if (normalizedAverage > 0.72 && yLow / 255 > 0.3) {
    return clamp((0.68 - normalizedAverage) * 1.2, "exposure");
  }
  return 0;
}

function suggestedTemperature(uAverage: number, vAverage: number): number {
  const chromaWarmth = (vAverage - 128 + (128 - uAverage)) / 128;
  return Math.abs(chromaWarmth) >= 0.08 ? clamp(-chromaWarmth * 0.25, "temperature") : 0;
}

function suggestedTint(uAverage: number, vAverage: number): number {
  const cast = uAverage + vAverage - 256;
  return Math.abs(cast) >= 10 ? clamp(-cast / 512, "tint") : 0;
}

export function statsToAdjust(
  stats: NumericStats,
): Pick<MediaTreatmentAnalysis, "adjust" | "measured"> {
  const yMin = Number(stats.yMin);
  const yLow = Number(stats.yLow ?? stats.yMin);
  const yMax = Number(stats.yMax);
  const yHigh = Number(stats.yHigh ?? stats.yMax);
  const yAvg = Number(stats.yAvg);
  const uAvg = Number(stats.uAvg);
  const vAvg = Number(stats.vAvg);
  const shadowClipRisk = Number(stats.shadowClipRisk ?? (yLow <= 16 ? 1 : 0));
  const highlightClipRisk = Number(stats.highlightClipRisk ?? (yHigh >= 235 ? 1 : 0));
  const percentileSpread = (yHigh - yLow) / 255;
  const normalizedAverage = yAvg / 255;
  const contrast = percentileSpread < 0.35 ? clamp((0.35 - percentileSpread) * 0.4, "contrast") : 0;

  return {
    adjust: {
      exposure: round(suggestedExposure(normalizedAverage, yLow, yHigh)),
      contrast: round(contrast),
      blacks: round(clamp(shadowClipRisk * 0.08, "blacks")),
      whites: round(clamp(-highlightClipRisk * 0.08, "whites")),
      temperature: round(suggestedTemperature(uAvg, vAvg)),
      tint: round(suggestedTint(uAvg, vAvg)),
    },
    measured: {
      frames: Number(stats.frames ?? 1),
      yMin: round(yMin),
      yLow: round(yLow),
      yAvg: round(yAvg),
      yHigh: round(yHigh),
      yMax: round(yMax),
      uAvg: round(uAvg),
      vAvg: round(vAvg),
      satAvg: round(Number(stats.satAvg ?? 0)),
      shadowClipRisk: round(shadowClipRisk),
      highlightClipRisk: round(highlightClipRisk),
    },
  };
}
