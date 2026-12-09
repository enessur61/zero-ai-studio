import { zeroPreAdmissionDelay, waitZeroAdmission } from './api.ts';

type Scene = { id: string; imagePrompt: string; imageUrl?: string };
type Project = { id: string; ownerId?: string; version: number; scenes: readonly Scene[] };

/** Each confirmed image is checkpointed before a different image is requested.
 * Only a server-attested pre-admission rejection can authorize a bounded retry. */
export async function prepareDeferredDirectorImages<P extends Project>(initial: P, io: {
  request(project: P, sceneId: string, signal?: AbortSignal): Promise<P>;
  refresh(projectId: string, signal?: AbortSignal): Promise<P>;
  accept(project: P): void;
  progress?(complete: number, total: number, waitingMs?: number): void;
  wait?(delayMs: number, signal?: AbortSignal): Promise<void>;
}, signal?: AbortSignal): Promise<P> {
  let current = initial;
  const assertIdentity = (next: P) => {
    if (next.id !== current.id || next.ownerId !== current.ownerId || next.scenes.length !== current.scenes.length ||
        next.scenes.some((scene, i) => scene.id !== current.scenes[i].id || scene.imagePrompt !== current.scenes[i].imagePrompt ||
          (current.scenes[i].imageUrl && scene.imageUrl !== current.scenes[i].imageUrl))) {
      throw new Error('Szenenbild-Vertrag wurde geaendert. Episode neu laden.');
    }
  };
  for (const scene of initial.scenes) {
    signal?.throwIfAborted();
    if (current.scenes.find(item => item.id === scene.id)?.imageUrl) continue;
    const complete = current.scenes.filter(item => item.imageUrl).length;
    io.progress?.(complete, current.scenes.length);
    for (let attempt = 0; ; attempt++) {
      let next: P;
      try { next = await io.request(current, scene.id, signal); }
      catch (error) {
        const delay = zeroPreAdmissionDelay(error);
        if (delay === undefined || attempt > 0) throw error;
        io.progress?.(complete, current.scenes.length, delay);
        await (io.wait ?? waitZeroAdmission)(delay, signal);
        signal?.throwIfAborted();
        const refreshed = await io.refresh(current.id, signal);
        assertIdentity(refreshed);
        if (refreshed.version !== current.version) throw new Error('Projektversion geaendert. Episode neu laden.');
        current = refreshed;
        continue;
      }
      signal?.throwIfAborted();
      assertIdentity(next);
      if (next.version !== current.version + 1 || !next.scenes.find(item => item.id === scene.id)?.imageUrl) {
        throw new Error('Szenenbild-Checkpoint nicht bestaetigt. Kein zweiter Auftrag.');
      }
      current = next; io.accept(next); io.progress?.(current.scenes.filter(item => item.imageUrl).length, current.scenes.length);
      break;
    }
  }
  return current;
}
