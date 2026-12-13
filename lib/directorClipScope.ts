import { validZeroGpuResultPath } from '../src/zero/core/mediaContracts.ts';
/** Server-bound film clip identity, never an authorization by itself. */
export type DirectorClipModelId = 'ltx23' | 'ltx25audio' | 'ltx25' | 'sadtalker';
export type ClipSurface = 'video-studio';
export type DirectorClipScope = { projectId: string; sceneId: string; projectVersion: number; projectUpdatedAt: string; signature: string; surface?: ClipSurface };
export type DurableDirectorClip = { sceneId: string; signature: string; model: DirectorClipModelId; endpoint: string; eventId?: string; resultPath?: string; surface?: ClipSurface };
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(v);
export function isDirectorClipSignature(v: unknown): v is string { return typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v); }
export function isDirectorClipEvent(v: unknown): v is string { return typeof v === 'string' && /^[\w-]{1,128}$/u.test(v); }
export function isDirectorClipModelEndpoint(model: unknown, endpoint: unknown, surface?: unknown): model is DirectorClipModelId {
  if (surface !== undefined && surface !== 'video-studio') return false;
  if (model === 'ltx23') return endpoint === '/generate_video';
  if (model === 'ltx25audio') return endpoint === '/generate' || endpoint === '/ltx25_image_audio_to_video_generate';
  return surface === 'video-studio' && ((model === 'ltx25' && endpoint === '/run') || (model === 'sadtalker' && endpoint === '/generate'));
}
export function directorClipOrigin(model: DirectorClipModelId): string {
  switch(model) {
    case 'ltx23': return 'https://lightricks-ltx-2-3.hf.space';
    case 'ltx25audio': return 'https://naicoi-ltx25-image-audio-to-video.hf.space';
    case 'ltx25': return 'https://lightricks-ltx-2-5.hf.space';
    case 'sadtalker': return 'https://henrybit-sadtalker-demo.hf.space';
  }
}
export function readDirectorClipScope(value: unknown): DirectorClipScope | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (!id(v.projectId) || !id(v.sceneId) || typeof v.projectVersion !== 'number' || !Number.isSafeInteger(v.projectVersion) || v.projectVersion < 1 ||
      typeof v.projectUpdatedAt !== 'string' || v.projectUpdatedAt.length > 64 || !Number.isFinite(Date.parse(v.projectUpdatedAt)) || !isDirectorClipSignature(v.signature) || (v.surface!==undefined&&v.surface!=='video-studio')) return;
  return { projectId: v.projectId, sceneId: v.sceneId, projectVersion: v.projectVersion, projectUpdatedAt: v.projectUpdatedAt, signature: v.signature, ...(v.surface==='video-studio'&&{surface:v.surface}) };
}
export function readDurableDirectorClips(value: unknown): DurableDirectorClip[] {
  if (!Array.isArray(value) || value.length > 8) throw new Error('Dauerhaftes Video-Auftragsjournal ungültig. Kein neuer KI-Auftrag.');
  const seen = new Set<string>();
  return value.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Video-Auftragsjournal ungültig.');
    const v = value as Record<string, unknown>;
    if (!id(v.sceneId) || seen.has(v.sceneId) || !isDirectorClipSignature(v.signature) || !isDirectorClipModelEndpoint(v.model, v.endpoint,v.surface) ||
        typeof v.endpoint !== 'string' || (v.eventId !== undefined && !isDirectorClipEvent(v.eventId)) || (v.resultPath !== undefined && (!v.eventId || !validZeroGpuResultPath(v.resultPath)))) throw new Error('Video-Auftragsjournal mehrdeutig oder ungültig. Kein neuer KI-Auftrag.');
    seen.add(v.sceneId);
    return {sceneId:v.sceneId,signature:v.signature,model:v.model,endpoint:v.endpoint,...(v.surface==='video-studio'&&{surface:v.surface as ClipSurface}),...(typeof v.eventId === 'string' && {eventId:v.eventId}), ...(typeof v.resultPath === 'string' && {resultPath:v.resultPath})};
  });
}
