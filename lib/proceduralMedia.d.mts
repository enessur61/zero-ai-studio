export interface VisualEffectPlan {
  effect?: string;
  look?: string;
  post?: import('./cinematicPerformance.mjs').PostCue;
  particles: ReadonlyArray<{ x: number; y: number; speed: number; size: number; alpha: number }>;
}
export function usesJointRig(context: string): boolean;
export function jointOrLegacy(start: [number, number], end: [number, number], legacy: [number, number], upper: number, lower: number): [number, number];
export function compileVisualEffects(context: string, sceneIndex: number): VisualEffectPlan | undefined;
export function drawVisualEffects(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, durationSec: number, plan?: VisualEffectPlan): void;
