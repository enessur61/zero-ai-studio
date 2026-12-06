export type LocalFocus = 'links' | 'rechts' | 'oben' | 'unten' | 'mitte';
export type LocalTransition = 'wischen links' | 'wischen rechts' | 'iris' | 'schwarzblende';
export interface LocalEditPlan { focus?: LocalFocus; transition?: LocalTransition; }
export function compileLocalEdit(text: string): LocalEditPlan | undefined;
export function focusedCover(focus: LocalFocus | undefined, width: number, height: number, drawW: number, drawH: number, cameraX: number, cameraY: number): { x: number; y: number };
export function localTransitionKind(plan: LocalEditPlan | undefined, strict: boolean | undefined, previousIsVideo: boolean, currentIsVideo: boolean): LocalTransition | undefined;
export function drawLocalTransition(ctx: CanvasRenderingContext2D, width: number, height: number, kind: LocalTransition | undefined, progress: number, paint: (alpha: number) => void): void;

export function localRhythmFrames(context: string, baseline: number, sceneFrames: number, fps: number, strict: boolean | undefined, previousVideo: boolean, currentVideo: boolean): number;
