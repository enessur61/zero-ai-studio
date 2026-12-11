export interface DirectorCastAnchor {
  characterId: string;
  scene: number;
  imageDescription: string;
}
export function directorSoloAppearance(shot: { characterIds?: unknown; imagePrompt: string }, clean: (value: string) => string): Omit<DirectorCastAnchor, 'scene'> | undefined;
export function directorCastAnchors(shots: readonly { characterIds?: unknown; imagePrompt: string }[], budget: number, clean: (value: string) => string): DirectorCastAnchor[];
