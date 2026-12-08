export type ZeroGpuQuotaModel = 'ltx23' | 'ltx25' | 'ltx25audio' | 'sadtalker' | 'qwen3tts';

export const ZERO_GPU_QUOTA_REQUIREMENTS: Readonly<Record<ZeroGpuQuotaModel, number>> = {
  ltx23: 75,
  ltx25: 120,
  ltx25audio: 92,
  sadtalker: 115,
  qwen3tts: 60,
};

export function zeroGpuQuotaRequirement(model: string): number | undefined {
  return Object.entries(ZERO_GPU_QUOTA_REQUIREMENTS).find(([name]) => name === model)?.[1];
}
