export function motionSourceDuration(context: string): number | undefined;
export function appendImportedMotionTiming(cue: string, durationSec: number, action: string | null): string;
export function motionPlaybackProgress(progress: number, sceneDurationSec: number | undefined, sourceDurationMs: number | undefined, action: string | undefined): number;
export function usesImportedMotionClock(sceneDurationSec: number | undefined, sourceDurationMs: number | undefined, action: string | undefined): boolean;
export function compileMotionTangents(data: Int8Array, stride: number, count: number): Float32Array;
export function sampleSmoothMotionChannels(data: Int8Array, tangents: Float32Array, stride: number, lo: number, hi: number, t: number): Float64Array;
