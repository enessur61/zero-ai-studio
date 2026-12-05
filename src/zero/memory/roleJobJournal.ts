import { productionSignature } from '../../../lib/productionSignature.ts';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface RoleJob { eventId?: string; resultPath?: string; archived?: true }
export const validRoleEvent = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

/** Persist only a relative, query-free result path on the pinned Qwen host. */
export function validRoleResultPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096 || !/^\/(?:gradio_api\/)?file=/.test(value) || /[?#\\\x00-\x20]/u.test(value)) return false;
  const url = new URL(value, 'https://qwen-qwen3-tts.hf.space');
  return url.origin === 'https://qwen-qwen3-tts.hf.space' && url.pathname === value;
}

/** No dialogue or audio is stored here, only a content-addressed key and job ID.
 * A submission with unknown outcome remains blocked; never automatically POST twice. */
export async function createRoleJobJournal(projectId: string, speakerId: string, text: string, voice: string, storage?: Store) {
  const identity = await productionSignature({ projectId, speakerId, text, voice, model: 'Qwen3-TTS 0.6B ZeroGPU' });
  const key = 'zero:role-job:v1:' + identity;
  function store(): Store {
    const value = storage ?? globalThis.localStorage;
    if (!value) throw new Error('Sprachauftrag kann nicht gesichert werden. Kein neuer Auftrag gestartet.');
    return value;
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
        (Object.hasOwn(value, 'archived') && ((value as RoleJob).archived !== true || Object.hasOwn(value, 'eventId')))) throw new Error('Sprachauftrag-Checkpoint ungültig.');
    return { ...(Object.hasOwn(value, 'eventId') && { eventId: (value as RoleJob).eventId }), ...(Object.hasOwn(value, 'resultPath') && { resultPath: (value as RoleJob).resultPath }), ...(Object.hasOwn(value, 'archived') && { archived: true as const }) };
  }
  return {
    key, read,
    begin() {
      if (read()) throw new Error('Sprachauftrag bereits vorgemerkt. Kein neuer Auftrag gestartet.');
      store().setItem(key, JSON.stringify({ version: 1 }));
    },
    accepted(eventId: string) {
      const current = read();
      if (!current || current.archived || current.eventId || !validRoleEvent(eventId)) throw new Error('Sprachauftrag-Bestätigung ungültig.');
      store().setItem(key, JSON.stringify({ version: 1, eventId }));
    },
    result(path: string) {
      const current = read();
      if (!current?.eventId || current.archived || !validRoleResultPath(path) ||
          (current.resultPath && current.resultPath !== path)) throw new Error('Sprachauftrag-Ergebnis kann nicht zugeordnet werden.');
      store().setItem(key, JSON.stringify({ version: 1, eventId: current.eventId, resultPath: path }));
    },
    archived() {
      if (!read()?.eventId) throw new Error('Sprachauftrag ohne bestätigte Auftrags-ID kann nicht abgeschlossen werden.');
      store().setItem(key, JSON.stringify({ version: 1, archived: true }));
    },
    clear() { const current = read(); if (current && !current.archived) store().removeItem(key); },
  };
}
