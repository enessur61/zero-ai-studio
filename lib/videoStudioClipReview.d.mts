export function reviewStudioClip(blob: Blob, cutDurationSec: number, signal: AbortSignal | undefined,
  inspect: (url: string, signal?: AbortSignal, createVideo?: () => HTMLVideoElement, untilSec?: number) => Promise<{duration: number; width: number; height: number}>,
  urls?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>): Promise<{duration: number; width: number; height: number; short: boolean}>;
export function captureStudioCutReference(scenes: readonly {id: string; durationSec: number}[], sceneId: string, url: string, signal: AbortSignal | undefined,
  capture: (url: string, signal?: AbortSignal, createVideo?: () => HTMLVideoElement, createCanvas?: () => HTMLCanvasElement, cutDurationSec?: number, requireCoverage?: boolean) => Promise<Blob>): Promise<Blob>;
