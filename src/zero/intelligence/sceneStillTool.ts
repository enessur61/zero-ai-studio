/** Scene-local tool selection, not authority to generate or replace media. */
export interface StillToolScene {
  imageUrl?: string;
  videoUrl?: string;
  videoPrompt?: string;
}

/** A unique explicit technical grade cue can only edit a local still.
 * Do not change declared clips, strict neural productions, stylized grades,
 * or ambiguous instructions. The original source remains authoritative. */
export function routeSceneStillTool(scene: StillToolScene, strict: boolean): 'original' | 'technical-grade' {
  const prompt = scene.videoPrompt;
  if (strict || !scene.imageUrl || scene.videoUrl || typeof prompt !== 'string' || prompt.length > 8192 ||
      /\bFarblook\s*:/iu.test(prompt) || (prompt.match(/\bFarbkorrektur\s*:/giu)?.length ?? 0) !== 1) return 'original';
  return /(?:^|[.!?;\n]\s*)Farbkorrektur:\s*technisch(?=\s*(?:[.!?;\n]|$))/iu.test(prompt)
    ? 'technical-grade' : 'original';
}
