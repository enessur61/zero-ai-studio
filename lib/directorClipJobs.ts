import { readDurableDirectorClips } from './directorClipScope.ts';
import { validZeroGpuResultPath } from '../src/zero/core/mediaContracts.ts';
import type { DirectorClipModel } from './directorModelRouter.ts';
import { productionArchiveId } from './productionSignature.ts';
import { signedArchiveIdentity, type ArchivedSceneClip } from './fullSceneClips.ts';
import { requireClipByteIdentity, ProjectVideoIntegrityError, type ClipByteIdentity } from './projectVideoDecodeSource.ts';

type JobStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type DirectorClipJob = {
  signature: string;
  model: DirectorClipModel;
  endpoint: string;
  eventId?: string;
  resultPath?: string;
  /** The server has returned the matching durable claim. */
  serverBacked?: true;
};

const prefix = 'zero:director-clip-job:v1:';
const isSignature = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const isZeroGpuEventId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

export function isDirectorClipEndpoint(model: DirectorClipModel, endpoint: string): boolean {
  return model === 'ltx23' ? endpoint === '/generate_video'
    : model === 'ltx25audio' && (endpoint === '/generate' || endpoint === '/ltx25_image_audio_to_video_generate');
}

export function createDirectorClipJournal(projectId: string, sceneId: string, storage?: JobStore) {
  const key = prefix + JSON.stringify([projectId, sceneId]);
  let store: JobStore | undefined;
  try { store = storage ?? globalThis.localStorage; } catch { /* blocked storage */ }

  function requireStorage(): JobStore {
    if (!store) throw new Error('Der Browser kann den Videoauftrag nicht sichern. Kein neuer KI-Auftrag gestartet.');
    return store;
  }

  function read(): DirectorClipJob | undefined {
    const raw = requireStorage().getItem(key);
    if (raw === null) return;
    let job: DirectorClipJob;
    try { job = JSON.parse(raw); } catch { throw new Error('Video-Auftragscheckpoint beschädigt. Kein neuer KI-Auftrag gestartet.'); }
    if (!job || !isSignature(job.signature) || !isDirectorClipEndpoint(job.model, job.endpoint) ||
        (job.eventId !== undefined && !isZeroGpuEventId(job.eventId)) ||
        (job.serverBacked !== undefined && job.serverBacked !== true) ||
        (job.resultPath !== undefined && (!job.eventId || !validZeroGpuResultPath(job.resultPath)))) {
      throw new Error('Video-Auftragscheckpoint ungültig. Kein neuer KI-Auftrag gestartet.');
    }
    return job;
  }

  function save(job: DirectorClipJob) {
    const storage = requireStorage();
    const serialized = JSON.stringify(job);
    try {
      storage.setItem(key, serialized);
      if (storage.getItem(key) === serialized) return;
    } catch { /* Treat inaccessible storage like an unconfirmed write. */ }
    throw new Error('Video-Auftragscheckpoint wurde nicht bestätigt. Kein automatischer Neuversuch.');
  }

  return {
    key,
    read,
    /** A server-owned event can fill a lost local checkpoint, never overwrite a conflicting one. */
    restoreFromServer(remote: DirectorClipJob) {
      const local = read();
      if (!isSignature(remote.signature) || !isDirectorClipEndpoint(remote.model, remote.endpoint) ||
          (remote.eventId !== undefined && !isZeroGpuEventId(remote.eventId)) ||
          (remote.resultPath !== undefined && (!remote.eventId || !validZeroGpuResultPath(remote.resultPath))) ||
          (local && (local.signature !== remote.signature || local.model !== remote.model || local.endpoint !== remote.endpoint ||
            (local.eventId !== undefined && local.eventId !== remote.eventId) ||
            (local.resultPath !== undefined && remote.resultPath !== undefined && local.resultPath !== remote.resultPath)))) throw new Error('Lokaler und dauerhafter Videoauftrag widersprechen sich. Keine Neuerzeugung.');
      if (!local || !local.serverBacked || (!local.eventId && remote.eventId) || (!local.resultPath && remote.resultPath)) {
        save({ ...local, ...remote, serverBacked:true });
      }
    },
    begin(signature: string, model: DirectorClipModel, endpoint: string) {
      if (!isSignature(signature) || !isDirectorClipEndpoint(model, endpoint) || read()) throw new Error('Ein Videoauftrag ist bereits vorgemerkt oder ungültig.');
      save({ signature, model, endpoint });
    },
    accepted(signature: string, eventId: string) {
      const job = read();
      if (!job || job.signature !== signature || job.eventId || !isZeroGpuEventId(eventId)) throw new Error('Video-Auftragsbestätigung kann nicht zugeordnet werden.');
      save({ ...job, eventId });
    },
    result(signature: string, path: string) {
      const job = read();
      if (!job?.eventId || job.signature !== signature || !validZeroGpuResultPath(path) ||
          (job.resultPath !== undefined && job.resultPath !== path)) {
        throw new Error('Video-Auftragsergebnis kann nicht zugeordnet werden.');
      }
      save({ ...job, resultPath: path });
    },
    clear(signature: string) {
      if (read()?.signature === signature) requireStorage().removeItem(key);
    },
  };
}

/** Project ownership/revision is checked by the caller before hydrating. */
export function restoreDurableDirectorClips(projectId: string, scenes: readonly {id:string}[], value: unknown, storage?: JobStore) {
  const jobs = readDurableDirectorClips(value);
  if (jobs.some(job => scenes.filter(scene => scene.id === job.sceneId).length !== 1)) throw new Error('Dauerhafter Videoauftrag passt nicht zur Szene.');
  for (const {sceneId, ...job} of jobs) createDirectorClipJournal(projectId, sceneId, storage).restoreFromServer(job);
}

/** Inspect every reservation before new clip work. An unknown submission can
 * only proceed to normal recovery if its exact archive key is present. This
 * read-only preflight neither validates media nor clears any journal. */
export async function assertNoUnresolvedClipReservations(
  projectId: string, scenes: readonly { id: string; title: string }[],
  assets: readonly ArchivedSceneClip[], signal?: AbortSignal, storage?: JobStore,
): Promise<boolean> {
  signal?.throwIfAborted();
  // Conservative timing lock, not proof that the archive is reusable.
  const sceneIds = new Set(scenes.map(scene => scene.id));
  let started = assets.some(asset => asset.projectId === projectId && sceneIds.has(asset.sceneId));
  for (const scene of scenes) {
    signal?.throwIfAborted();
    const job = createDirectorClipJournal(projectId, scene.id, storage).read();
    if (!job) continue;
    started = true;
    if (job.eventId) continue;
    const id = await productionArchiveId(projectId, scene.id, job.signature);
    signal?.throwIfAborted();
    if (signedArchiveIdentity(assets, id, projectId, scene.id, job.signature) !== 'matching') {
      throw new Error(`„${scene.title}“: Status des vorherigen Videoauftrags unbekannt. Kein neuer KI-Auftrag gestartet.`);
    }
  }
  return started;
}

/** A role-binding save or voice switch must not move an already started cut. */
export function assertStartedClipTimeline(expected: readonly {id:string;durationSec:number}[], saved: readonly {id:string;durationSec:number}[]): void {
  if(expected.length!==saved.length||expected.some((scene,index)=>scene.id!==saved[index]?.id||scene.durationSec!==saved[index]?.durationSec)) {
    throw new Error('Die gespeicherten Schnittgrenzen eines begonnenen KI-Films wurden verändert. Episode neu öffnen; kein neuer Videoauftrag gestartet.');
  }
}

/** Only a completed, identified journal result can supply original bytes for
 * a damaged signed archive. No model selection or submission callback exists. */
export async function repairPendingDirectorClip(
  job: DirectorClipJob | undefined, signature: string, expected: ClipByteIdentity,
  io: {
    confirm(job: DirectorClipJob, proof: ClipByteIdentity, signal?: AbortSignal): Promise<void>;
    readResult(job: DirectorClipJob, signal?: AbortSignal): Promise<Blob>;
    repair(blob: Blob, proof: ClipByteIdentity, signal?: AbortSignal): Promise<void>;
  }, signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  if (!job || !isSignature(signature) || job.signature !== signature || !isDirectorClipEndpoint(job.model, job.endpoint) ||
      !isZeroGpuEventId(job.eventId) || !validZeroGpuResultPath(job.resultPath)) {
    throw new ProjectVideoIntegrityError('Kein eindeutig abgeschlossenes Originalergebnis verfügbar. Keine Reparatur oder Neuerzeugung.');
  }
  const exactJob = Object.freeze({ ...job });
  const proof = requireClipByteIdentity(expected);
  await io.confirm(exactJob, proof, signal);
  signal?.throwIfAborted();
  const result = await io.readResult(exactJob, signal);
  signal?.throwIfAborted();
  await io.confirm(exactJob, proof, signal);
  signal?.throwIfAborted();
  await io.repair(result, proof, signal);
  signal?.throwIfAborted();
}

export { withDirectorClipJobLock } from '../src/zero/kernel/productionLock.ts';
