export interface DirectorCastAnchor {
  characterId: string;
  scene: number;
  imageDescription: string;
}
export function directorCastAnchors(shots: readonly { characterIds?: unknown; imagePrompt: string }[], budget: number, clean: (value: string) => string): DirectorCastAnchor[];
