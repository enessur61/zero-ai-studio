/** Validate known prerequisites of an explicitly required lip-sync plan before
 * any new video request. Reference bytes, provider availability and exact
 * archive signatures must still be checked in the actual clip path. */
export function assertRequiredLipSyncPlan(input: {
  required: boolean;
  phase?: 'structure' | 'media';
  sendClipReferences: boolean;
  sendAudioReferences: boolean;
  useVoice: boolean;
  scenes: readonly { title: string; hasCharacterDialogue: boolean; singleActorDialogue: boolean; hasVoiceAudio: boolean }[];
}): void {
  if (!input.required) return;
  for (const scene of input.scenes) {
    if (!scene.hasCharacterDialogue) continue;
    if (!input.sendClipReferences || !input.sendAudioReferences || !input.useVoice ||
        !scene.singleActorDialogue || (input.phase !== 'structure' && !scene.hasVoiceAudio)) {
      throw new Error(`„${scene.title}“: Angeforderte Lippenanimation benötigt eine einzeln sichtbare sprechende Figur, eine vollständige Sprecheraufnahme sowie freigegebene Bild- und Audioreferenzen. Keine neuen Clips gestartet.`);
    }
  }
}
