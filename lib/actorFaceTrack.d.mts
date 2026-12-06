export interface ActorFaceFrame { gaze: number; brow: number; eyes: number; head: number; }
export function actorFaceAt(context: string, progress: number, amplitude?: number): ActorFaceFrame | undefined;
