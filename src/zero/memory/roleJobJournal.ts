import { validZeroGpuResultPath } from '../core/mediaContracts.ts';
import { productionSignature } from '../../../lib/productionSignature.ts';
import type { NarratorDirection } from '../../../lib/narratorDirection.ts';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface RoleJob { eventId?: string; resultPath?: string; archived?: true; assetId?: string }
export const validRoleEvent = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

/** Retain the public role-journal validator name for existing callers. */
export const validRoleResultPath = validZeroGpuResultPath;

/** No dialogue or audio is stored here, only a content-addressed key and job ID.
 * A submission with unknown outcome remains blocked; never automatically POST twice. */
export async function createRoleJobJournal(projectId: string, speakerId: string, text: string, voice: string, storage?: Store, manualScope?: { sceneId: string; turnIndex: number; previousAssetId: string }, performance?: NarratorDirection) {
  const identity = await productionSignature({ projectId, speakerId, text, voice, model: 'Qwen3-TTS 0.6B ZeroGPU', ...(performance && { performance }), ...(manualScope && { manualScope }) });
  const key = 'zero:role-job:v1:' + identity;
  function store(): Store {
    const value = storage ?? globalThis.localStorage;
    if (!value) throw new Error('Sprachauftrag kann nicht gesichert werden. Kein neuer Auftrag gestartet.');
    return value;
  }
  function write(value: RoleJob): void {
    const target = store();
    const raw = JSON.stringify({ version: 1, ...value });
    target.setItem(key, raw);
    // Never authorize submission or advance a checkpoint on an unconfirmed write.
    if (target.getItem(key) !== raw) throw new Error('Sprachauftrag-Checkpoint konnte nicht bestätigt werden.');
  }
  function read(): RoleJob | undefined {
    const raw = store().getItem(key);
    if (raw === null) return;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new Error('Sprachauftrag-Checkpoint beschädigt.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'version') ||
        (value as { version: unknown }).version !== 1 ||
        (Object.hasOwn(value, 'eventId') && !validRoleEvent((value as RoleJob).eventId)) ||
        (Object.hasOwn(value, 'resultPath') && (!validRoleEvent((value as RoleJob).eventId) || !validRoleResultPath((value as RoleJob).resultPath))) ||
        (Object.hasOwn(value, 'assetId') && ((value as RoleJob).archived !== true || !validRoleEvent((value as RoleJob).assetId))) ||
        (Object.hasOwn(value, 'archived') && ((value as RoleJob).archived !== true || Object.hasOwn(value, 'eventId')))) throw new Error('Sprachauftrag-Checkpoint ungültig.');
    return { ...(Object.hasOwn(value, 'eventId') && { eventId: (value as RoleJob).eventId }), ...(Object.hasOwn(value, 'resultPath') && { resultPath: (value as RoleJob).resultPath }), ...(Object.hasOwn(value, 'archived') && { archived: true as const }), ...(Object.hasOwn(value, 'assetId') && { assetId: (value as RoleJob).assetId }) };
  }
  return {
    key, read,
    begin() {
      if (read()) throw new Error('Sprachauftrag bereits vorgemerkt. Kein neuer Auftrag gestartet.');
      write({});
    },
    accepted(eventId: string) {
      const current = read();
      if (!current || current.archived || current.eventId || !validRoleEvent(eventId)) throw new Error('Sprachauftrag-Bestätigung ungültig.');
      write({ eventId });
    },
    result(path: string) {
      const current = read();
      if (!current?.eventId || current.archived || !validRoleResultPath(path) ||
          (current.resultPath && current.resultPath !== path)) throw new Error('Sprachauftrag-Ergebnis kann nicht zugeordnet werden.');
      write({ eventId: current.eventId, resultPath: path });
    },
    archived(assetId?: string) {
      if (assetId !== undefined && !validRoleEvent(assetId)) throw new Error('Ungültige archivierte Rollenaufnahme.');
      if (!read()?.eventId) throw new Error('Sprachauftrag ohne bestätigte Auftrags-ID kann nicht abgeschlossen werden.');
      write({ archived: true, ...(assetId && { assetId }) });
    },
    clear() {
      const current = read();
      if (!current || current.archived) return;
      const target = store();
      target.removeItem(key);
      if (target.getItem(key) !== null) throw new Error('Sprachauftrag-Checkpoint-Löschung konnte nicht bestätigt werden.');
    },
  };
}
