import { castAudioDigest } from './castTimeline.mjs';
import { projectScorePlan, matchesScore, scoreTitle, SCORE_MODEL } from '../src/zero/studio/directorScore.ts';
import { productionProjectIdentity, samePreparedScene } from '../src/zero/compiler/persistedSceneContract.ts';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';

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
    if (tracks.length !== 1 || !matchesScore(tracks[0],plan) ||
        project.assets.some(item => item.type !== 'music' && item.url === tracks[0].url) ||
        await castAudioDigest(tracks[0].url) !== tracks[0].audioDigest) throw Error('Vorhandene Musik ist mehrdeutig oder beschädigt. Keine neue Komposition.');
    signal?.throwIfAborted();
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
  if (!hash || !matchesScore({...request,id:'pending',createdAt:'',audioDigest:hash},plan)) throw Error('Ungültige Musikdatei.');
  const { project: saved, asset } = await services.save(request,signal);
  signal?.throwIfAborted();
  const stored = saved.assets.filter(item => item.type==='music'||item.modelId===SCORE_MODEL);
  if (saved.id !== project.id || saved.ownerId !== project.ownerId || saved.version !== project.version ||
      saved.status !== project.status || productionProjectIdentity(saved)!==identity ||
      saved.scenes.length!==project.scenes.length || saved.scenes.some((scene,i)=>!samePreparedScene(scene,project.scenes[i])) ||
      stored.length!==1 || saved.assets.some(item => item.type !== 'music' && item.url === url) || stored[0].id !== asset.id || stored[0].url !== url || stored[0].audioDigest !== hash || !matchesScore(stored[0],plan) ||
      !project.assets.every(old=>saved.assets.some(item=>item.id===old.id && item.url===old.url && item.audioDigest===old.audioDigest))) {
    throw Error('Der Server hat die Komposition oder den zugehörigen Schnitt nicht bestätigt.');
  }
  return saved;
}
