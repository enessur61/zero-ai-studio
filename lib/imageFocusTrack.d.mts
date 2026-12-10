export interface ImageFocusTrack { clock?: 'scene'; x: (progress: number) => number; y: (progress: number) => number; zoom: (progress: number) => number; }
export function compileImageFocusTrack(context: string): ImageFocusTrack | undefined;
export function compileSceneImageFocusTrack(scene: { imageUrl?: string | null; videoUrl?: string | null; videoPrompt: string }, strict?: boolean): ImageFocusTrack | undefined;
export function trackedImageCover(track: ImageFocusTrack | undefined, progress: number, width: number, height: number, sourceWidth: number, sourceHeight: number, isVideo?: boolean): { x: number; y: number; drawW: number; drawH: number } | undefined;
