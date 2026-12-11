export type LightCue = 'suchlicht' | 'notlicht' | 'fensterlicht';
export type PostCue = 'vignette' | 'lichtsaum';
export interface StageLighting { direction: [number,number,number]; ambient: number; key: number; tint: [number,number,number]; }
export function resolveLightCue(context: string): LightCue | undefined;
export function resolvePostCue(context: string): PostCue | undefined;
export function speechGesture(context: string, action: string, mouthOpen: number): number;
export function stageLighting(mode: LightCue | undefined, progress: number, duration: number): StageLighting | undefined;
export function shadeStageFace(color: [number,number,number], normal: [number,number,number], fog: number, lighting: StageLighting): number[];
export function drawCinematicFinish(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, duration: number, post?: PostCue): void;
export function stageCostume(accent?: string): { sleeve: [number,number,number]; hood: [number,number,number] };
