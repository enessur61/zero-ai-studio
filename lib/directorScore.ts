import { castAudioDigest } from './castTimeline.mjs';
import { projectScorePlan, matchesScore, scoreTitle, SCORE_MODEL } from '../src/zero/studio/directorScore.ts';
import { productionProjectIdentity, samePreparedScene } from '../src/zero/compiler/persistedSceneContract.ts';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';
import type { AudioByteIdentity } from './directorExportResume.mjs';
import { readProductionAudio } from './sourceAudioProvenance.ts';
import { inspectGeneratedStudioWavBytes } from './studioWavQuality.ts';

/** Ephemeral handoff of the exact archived score to the existing renderer.
 * The URL digest identifies the asset; the byte digest identifies the WAV. */
export interface DirectorScoreSource { readonly url: string; readonly identity: AudioByteIdentity }

async function verifyScoreBytes(asset: ProjectAsset, plan: ReturnType<typeof projectScorePlan>, signal?: AbortSignal): Promise<DirectorScoreSource> {
  signal?.throwIfAborted();
  const {url,audioDigest}=asset;
  if (!matchesScore(asset,plan) || await castAudioDigest(url) !== audioDigest) throw Error('Vorhandene Musik ist mehrdeutig oder beschädigt. Keine neue Komposition.');
  return verifyScoreWav(url,plan,signal);
}
async function verifyScoreWav(url:string, plan:ReturnType<typeof projectScorePlan>,signal?:AbortSignal):Promise<DirectorScoreSource> {
  const source = await readProductionAudio(url,signal);
  // Require canonical base64 (only the final quartet can encode unused bits).
  const tail = source.bytes.length % 3 || 3;
  if (btoa(String.fromCharCode(...source.bytes.subarray(-tail))) !== url.slice(-4)) throw Error('Musikdatei ist nicht kanonisch gespeichert.');
  inspectGeneratedStudioWavBytes(source.bytes,{frames:plan.params.durationSec*24000,channels:2,sampleRate:24000});
  signal?.throwIfAborted();
  return {url,identity:source.identity};
}

/** Read-only verification; missing or damaged music never authorizes synthesis. */
export async function reviewDirectorScore(project: StudioProject, signal?: AbortSignal): Promise<DirectorScoreSource> {
  signal?.throwIfAborted();
  const plan=projectScorePlan(project);
  const tracks=project.assets.filter(item=>item.type==='music'||item.modelId===SCORE_MODEL);
  if (tracks.length!==1 || project.assets.some(item=>item.type!=='music'&&item.url.trim()===tracks[0].url) ||
      project.assets.filter(item=>item.id===tracks[0].id).length!==1) throw Error('Gespeicherte Filmmusik fehlt oder ist mehrdeutig. Keine neue Komposition.');
  return verifyScoreBytes(tracks[0],plan,signal);
}

type ScoreRequest = Pick<ProjectAsset,'type'|'title'|'modelId'|'durationSec'|'url'> & { expectedVersion:number };
type ScoreServices = {
  render: (plan: ReturnType<typeof projectScorePlan>, signal?: AbortSignal) => Promise<string>;
  save: (request: ScoreRequest, signal?: AbortSignal) => Promise<{asset:ProjectAsset;project:StudioProject}>;
};

/** A completed upload can be recovered after a lost response. No fresh
 * music is composed over a different, damaged or ambiguous project track. */
export async function prepareDirectorScore(project: StudioProject, services: ScoreServices, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const plan = projectScorePlan(project);
  const tracks = project.assets.filter(item=>item.type==='music'||item.modelId===SCORE_MODEL);
  if (tracks.length) {
    await reviewDirectorScore(project,signal);
    return project;
  }
  if (project.status !== 'Schnittbereit' || project.assets.length >= 200) throw Error('Lokale Filmmusik benötigt eine schnittbereite Episode und einen freien Assetplatz.');
  const identity = productionProjectIdentity(project);
  const url = await services.render(plan,signal);
  signal?.throwIfAborted();
  const request: ScoreRequest = { type:'music', title:scoreTitle(plan), modelId:SCORE_MODEL,
    durationSec:plan.params.durationSec, url, expectedVersion:project.version };
  const hash = await castAudioDigest(url);
  signal?.throwIfAborted();
  if (!hash) throw Error('Ungültige Musikdatei.');
  if (!matchesScore({...request,id:'pending',createdAt:'',audioDigest:hash},plan)) throw Error('Ungültige Musikdatei.');
  await verifyScoreWav(url,plan,signal);
  const { project: saved, asset } = await services.save(request,signal);
  signal?.throwIfAborted();
  const stored = saved.assets.filter(item => item.type==='music'||item.modelId===SCORE_MODEL);
  if (saved.id !== project.id || saved.ownerId !== project.ownerId || saved.version !== project.version ||
      saved.status !== project.status || saved.targetDurationSec !== project.targetDurationSec || productionProjectIdentity(saved)!==identity ||
      saved.scenes.length!==project.scenes.length || saved.scenes.some((scene,i)=>!samePreparedScene(scene,project.scenes[i])) ||
      stored.length!==1 || saved.assets.some(item => item.type !== 'music' && item.url === url) || stored[0].id !== asset.id || stored[0].url !== url || stored[0].audioDigest !== hash || !matchesScore(stored[0],plan) ||
      !project.assets.every(old=>saved.assets.some(item=>item.id===old.id && item.url===old.url && item.audioDigest===old.audioDigest))) {
    throw Error('Der Server hat die Komposition oder den zugehörigen Schnitt nicht bestätigt.');
  }
  return saved;
}
