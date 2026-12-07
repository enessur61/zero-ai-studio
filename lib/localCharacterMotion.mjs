import { denseBodyTrack, encodeDenseBodyCue } from './denseMotionTrack.mjs';
import { appendImportedMotionTiming, motionSourceDuration } from './motionPlayback.mjs';

// ZERO's local motion-tool selector. Only existing single-actor renderers,
// no provider call, media write, generated voice or inferred motion capture.
const maxScenes = 120;
const maxPrompt = 7800;
const actions = new Set(['walk', 'speak', 'reaction']);
const bodyCue = /Körperspur(?: HD)?:|Bewegungszeit:|Choreografie:|Sprechgestik:|Bodenkontakt:|Gangart:/iu;
const incompatible = /Ensemble:|ZERO DATENFILM|ZERO_DATA_FILM/iu;
const finiteDuration = value => Number.isFinite(value) && value > 0 && value <= 1200;
function style(prompt) {
  const matches = [...prompt.matchAll(/(?:^|[.!?\n]\s*)Renderstil:\s*(Figur 2D|Raum 3D)(?=\s*[.!?\n]|\s*$)/giu)];
  return matches.length === 1 && (prompt.match(/Renderstil:/giu)?.length ?? 0) === 1 ? matches[0][1].toLowerCase() : undefined;
}
function actor(scene) {
  return Array.isArray(scene?.characterIds) && scene.characterIds.length === 1 &&
    typeof scene.characterIds[0] === 'string' && scene.characterIds[0].trim() && scene.characterIds[0] !== 'narrator' ? scene.characterIds[0] : undefined;
}
function local(scene) {
  return actor(scene) && !scene.videoUrl && !scene.imageUrl && typeof scene.videoPrompt === 'string' &&
    scene.videoPrompt.length <= 8192 && finiteDuration(scene.durationSec) && !incompatible.test(scene.videoPrompt) && style(scene.videoPrompt);
}
function append(prompt, cue) {
  const prefix = prompt.trim();
  const result = `${prefix}${prefix && !/[.!?]$/u.test(prefix) ? '.' : ''} ${cue}`.trim();
  return result.length <= maxPrompt ? result : undefined;
}
function reusableCue(source, action) {
  const text = source.videoPrompt;
  if (/Choreografie:|Sprechgestik:|Bodenkontakt:|Gangart:/iu.test(text)) return undefined;
  const track = denseBodyTrack(text);
  if (!track) return undefined;
  const durationMs = motionSourceDuration(text);
  if (/Bewegungszeit:/iu.test(text) && durationMs === undefined) return undefined;
  // Timed metadata belongs only to the same speaking/reacting action.
  if (durationMs !== undefined && action === 'walk') return undefined;
  const rows = Array.from({length: track.count}, (_, i) => Array.from(track.data.subarray(i * track.stride, (i + 1) * track.stride)));
  const cue = encodeDenseBodyCue(rows, track.stride);
  return durationMs === undefined ? cue : appendImportedMotionTiming(cue, durationMs / 1000, action);
}

export function canSelectLocalCharacterMotion(scene, resolveAction) {
  return Boolean(local(scene) && !bodyCue.test(scene.videoPrompt) && actions.has(resolveAction(scene.videoPrompt)));
}

/** Resolve a local edit only. Existing project/asset and archive gates are
 * checked by the Studio before applying the plan. Sources come from earlier
 * scenes in the same persisted timeline, never another project or character.
 * All copied data is decoded and re-encoded; other scene fields stay intact. */
export function selectLocalCharacterMotion(scenes, targetId, resolveAction) {
  if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > maxScenes ||
      Array.from(scenes).some(s => !s || typeof s.id !== 'string' || !s.id.trim()) ||
      new Set(scenes.map(s => s.id)).size !== scenes.length) return undefined;
  const index = scenes.findIndex(s => s.id === targetId);
  if (index < 0) return undefined;
  const target = scenes[index];
  const targetStyle = local(target);
  if (!targetStyle || bodyCue.test(target.videoPrompt)) return undefined;
  const action = resolveAction(target.videoPrompt);
  if (!actions.has(action)) return undefined;
  for (let i = index - 1; i >= 0; i--) {
    const source = scenes[i];
    if (actor(source) !== actor(target) || local(source) !== targetStyle || resolveAction(source.videoPrompt) !== action) continue;
    const cue = reusableCue(source, action);
    if (!cue) continue;
    const videoPrompt = append(target.videoPrompt, cue);
    if (videoPrompt) return { tool: 'reuse', sourceSceneId: source.id, videoPrompt };
  }
  // No suitable stored capture: use the already executable procedural rig.
  // Speaking gesture follows the existing PCM/role gate, not a new inference.
  const cue = action === 'speak' ? 'Choreografie: dialog.' : 'Choreografie: ruhig.';
  const videoPrompt = append(target.videoPrompt, cue);
  return videoPrompt ? { tool: 'procedural', videoPrompt } : undefined;
}

/** Apply only to the exact snapshot and target object checked by the caller.
 * Never mutate the source, timing, voice, clip, or project metadata. */
export function applyLocalCharacterMotion(current, snapshot, targetId, plan) {
  if (current !== snapshot || !plan || typeof plan.videoPrompt !== 'string') return current;
  return current.map(scene => scene.id === targetId ? { ...scene, videoPrompt: plan.videoPrompt } : scene);
}

/** A local edit requires affirmative absence in both stores. Authentication,
 * network and corrupt-record uncertainty are not permission to edit. No clip
 * contents need be transferred into JS or cached for this check. */
export async function assertMotionArchiveClear(projectId, sceneId, signal, fetcher, hasLocal) {
  signal?.throwIfAborted();
  if (typeof projectId !== 'string' || !projectId.trim() || typeof sceneId !== 'string' || !sceneId.trim()) throw new Error('Bewegungsregie: Projekt oder Szene fehlt.');
  const response = await fetcher(`/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/video`, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
  });
  // Stop reading an existing media response. No new archive copy is created.
  if (response.body) void response.body.cancel().catch(() => {});
  signal?.throwIfAborted();
  if (response.ok) throw new Error('Bewegungsregie: vorhandener Archivclip bleibt unverändert.');
  if (response.status !== 404) throw new Error('Bewegungsregie: Archivstatus nicht bestätigt.');
  const present = await hasLocal(projectId, sceneId);
  signal?.throwIfAborted();
  if (present !== false) throw new Error('Bewegungsregie: lokaler Clip vorhanden oder Speicherstatus unklar.');
}
