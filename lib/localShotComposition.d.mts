export function paintLocalShot(ctx: CanvasRenderingContext2D, width: number, height: number, camera: {zoom: number; x: number; y: number}, paint: (ctx: CanvasRenderingContext2D) => void, finish: (ctx: CanvasRenderingContext2D) => void): void;
export function singleSceneCharacterKey(ids?: readonly string[]): string | undefined;
