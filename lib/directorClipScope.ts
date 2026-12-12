import { validZeroGpuResultPath } from '../src/zero/core/mediaContracts.ts';
/** Server-bound film clip identity, never an authorization by itself. */
export type DirectorClipModelId = 'ltx23' | 'ltx25audio';
export type DirectorClipScope = { projectId: string; sceneId: string; projectVersion: number; projectUpdatedAt: string; signature: string };
export type DurableDirectorClip = { sceneId: string; signature: string; model: DirectorClipModelId; endpoint: string; eventId?: string; resultPath?: string };
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(v);
export function isDirectorClipSignature(v: unknown): v is string { return typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v); }
export function isDirectorClipEvent(v: unknown): v is string { return typeof v === 'string' && /^[\w-]{1,128}$/u.test(v); }
export function isDirectorClipModelEndpoint(model: unknown, endpoint: unknown): model is DirectorClipModelId {
  return model === 'ltx23' ? endpoint === '/generate_video' : model === 'ltx25audio' && (endpoint === '/generate' || endpoint === '/ltx25_image_audio_to_video_generate');
}
export function readDirectorClipScope(value: unknown): DirectorClipScope | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (!id(v.projectId) || !id(v.sceneId) || typeof v.projectVersion !== 'number' || !Number.isSafeInteger(v.projectVersion) || v.projectVersion < 1 ||
      typeof v.projectUpdatedAt !== 'string' || v.projectUpdatedAt.length > 64 || !Number.isFinite(Date.parse(v.projectUpdatedAt)) || !isDirectorClipSignature(v.signature)) return;
  return { projectId: v.projectId, sceneId: v.sceneId, projectVersion: v.projectVersion, projectUpdatedAt: v.projectUpdatedAt, signature: v.signature };
}
export function readDurableDirectorClips(value: unknown): DurableDirectorClip[] {
  if (!Array.isArray(value) || value.length > 8) throw new Error('Dauerhaftes Video-Auftragsjournal ungültig. Kein neuer KI-Auftrag.');
  const seen = new Set<string>();
  return value.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Video-Auftragsjournal ungültig.');
    const v = value as Record<string, unknown>;
    if (!id(v.sceneId) || seen.has(v.sceneId) || !isDirectorClipSignature(v.signature) || !isDirectorClipModelEndpoint(v.model, v.endpoint) ||
        typeof v.endpoint !== 'string' || (v.eventId !== undefined && !isDirectorClipEvent(v.eventId)) || (v.resultPath !== undefined && (!v.eventId || !validZeroGpuResultPath(v.resultPath)))) throw new Error('Video-Auftragsjournal mehrdeutig oder ungültig. Kein neuer KI-Auftrag.');
    seen.add(v.sceneId);
    return {sceneId:v.sceneId,signature:v.signature,model:v.model,endpoint:v.endpoint,...(typeof v.eventId === 'string' && {eventId:v.eventId}), ...(typeof v.resultPath === 'string' && {resultPath:v.resultPath})};
  });
}
