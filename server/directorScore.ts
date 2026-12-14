import { createHash } from 'node:crypto';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';
import { projectScorePlan, matchesScore, SCORE_MODEL } from '../src/zero/studio/directorScore.ts';
import { inspectGeneratedStudioWav } from '../lib/studioWavQuality.ts';
import { parseBase64DataUrl } from './mediaUtils.ts';

/** An explicit local score cannot be displaced by a later generic asset write.
 * Do not change ordinary music handling for projects without this contract. */
export function conflictsWithDirectorScore(project: StudioProject, upload: Pick<ProjectAsset,'type'|'url'|'modelId'>): boolean {
  if (upload.modelId === SCORE_MODEL) return false; // The dedicated admission checks it.
  return (upload.type === 'music' && project.directorInput?.localScore === 1) ||
    project.assets.some(item => item.modelId === SCORE_MODEL && item.url === upload.url.trim());
}

type Admission = { status: 200; asset: ProjectAsset; existing: boolean } | { status: 400 | 409; error: string };
export async function admitDirectorScore(project: StudioProject, upload: ProjectAsset, version: unknown): Promise<Admission> {
  if (version !== project.version || project.directorInput?.localScore !== 1) {
    return { status:409, error:'Projektversion oder Musikauftrag stimmt nicht mehr.' };
  }
  try {
    const plan = projectScorePlan(project);
    const asset = { ...upload, audioDigest: createHash('sha256').update(upload.url).digest('hex') };
    if (!matchesScore(asset,plan) || asset.sourceText !== undefined || asset.voiceLabel !== undefined) throw Error();
    const audio = parseBase64DataUrl(upload.url,['audio/wav'],4*1024*1024);
    if (!audio || audio.data !== Buffer.from(audio.data,'base64').toString('base64')) throw Error();
    await inspectGeneratedStudioWav(new Blob([new Uint8Array(Buffer.from(audio.data,'base64'))],{type:'audio/wav'}),
      {frames:plan.params.durationSec * 24000,channels:2,sampleRate:24000});
    const existing = project.assets.filter(item=>item.type==='music' || item.modelId===SCORE_MODEL);
    if (project.assets.some(item => item.type !== 'music' && item.url === asset.url)) {
      return { status:409, error:'Die Musikdatei ist bereits einem anderen Medientyp zugeordnet.' };
    }
    if (existing.length === 1 && matchesScore(existing[0],plan) &&
        existing[0].url === asset.url && existing[0].audioDigest === asset.audioDigest) {
      return { status:200, asset:existing[0], existing:true };
    }
    if (existing.length || project.status !== 'Schnittbereit') return { status:409, error:'Bestehende Musik oder Schnittfassung bleibt erhalten.' };
    return { status:200, asset, existing:false };
  } catch {
    return { status:400, error:'Die lokale Komposition passt nicht zur Musikregie oder enthält keine gültige Studio-WAV.' };
  }
}
