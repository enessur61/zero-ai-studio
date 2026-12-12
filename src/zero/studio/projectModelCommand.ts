/** Explicit input only: no automatic project, memory or chat-history export. */
export const STUDIO_MODEL_KIND = 'studio-model-v1' as const;
export type StudioModelMode = 'chat' | 'coding' | 'vision' | 'image';
export type StudioModelCommand = { mode: StudioModelMode; prompt: string; assetId?: string };
const assetIdPattern = /^[A-Za-z0-9._:-]{1,128}$/u;
export const MAX_STUDIO_MODEL_IMAGE_BYTES = 2 * 1024 * 1024;
export const STUDIO_MODEL_RESULT_HEADER = 'ZERO MODELLERGEBNIS v1';
export function readStudioModelCommand(input: unknown): StudioModelCommand | undefined {
  if (typeof input !== 'string' || input.length > 12000) return;
  try {
    const value = JSON.parse(input) as StudioModelCommand;
    if (!value || !['chat', 'coding', 'vision', 'image'].includes(value.mode) || typeof value.prompt !== 'string' ||
        !value.prompt.trim() || value.prompt !== value.prompt.trim() || value.prompt.length > (value.mode === 'vision' ? 2000 : value.mode === 'image' ? 2048 : 8000) ||
        /[\u0000\u000b\u000c]/u.test(value.prompt) ||
        (value.mode === 'vision' ? typeof value.assetId !== 'string' || !assetIdPattern.test(value.assetId) : value.assetId !== undefined)) return;
    const canonical = { mode: value.mode, prompt: value.prompt, ...(value.mode === 'vision' && { assetId: value.assetId }) };
    if (JSON.stringify(canonical) !== input) return;
    return canonical;
  } catch { return; }
}
export function encodeStudioModelCommand(mode: StudioModelMode, prompt: string, assetId?: string): string | undefined {
  const encoded = JSON.stringify({ mode, prompt: prompt.trim(), ...(mode === 'vision' && { assetId }) });
  return readStudioModelCommand(encoded) ? encoded : undefined;
}
export function readStudioModelResult(text: string): { modelId: string; mode: StudioModelMode; answer: string } | undefined {
  if (typeof text !== 'string' || text.length > 32000) return;
  const match = /^ZERO MODELLERGEBNIS v1\nModell: ([A-Za-z0-9._:/-]{1,160})\nAufgabe: (chat|coding|vision)\n\n([\s\S]+)$/u.exec(text);
  if (!match || !match[3].trim() || match[3] !== match[3].trim() || /\u0000/u.test(match[3])) return;
  return { modelId: match[1], mode: match[2] as StudioModelMode, answer: match[3] };
}
