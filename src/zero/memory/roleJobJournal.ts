import { validZeroGpuResultPath } from '../core/mediaContracts.ts';
import { productionSignature, productionMediaDigest } from '../../../lib/productionSignature.ts';
import type { DurableDirectorRole } from '../../../lib/directorRoleScope.ts';
import type { NarratorDirection } from '../../../lib/narratorDirection.ts';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface RoleByteProof { sha256:string; sizeBytes:number }
export interface RoleJob { durable?:true; eventId?: string; resultPath?: string; archived?: true; assetId?: string; providerBytes?:RoleByteProof }
const validProof=(v:unknown):v is RoleByteProof=>{const p=v as Partial<RoleByteProof>|undefined;return Boolean(p&&typeof p.sha256==='string'&&/^[a-f0-9]{64}$/.test(p.sha256)&&Number.isSafeInteger(p.sizeBytes)&&p.sizeBytes!>=44&&p.sizeBytes!<=2*1024*1024);};
const sameProof=(a:RoleByteProof,b:RoleByteProof)=>a.sha256===b.sha256&&a.sizeBytes===b.sizeBytes;
async function roleByteProof(blob:Blob,signal?:AbortSignal):Promise<RoleByteProof>{
  if(blob.type!=='audio/wav'||blob.size<44||blob.size>2*1024*1024)throw new Error('Qwen-Audiodaten ungültig.');
  const sha256=await productionMediaDigest(blob,signal);if(!sha256)throw new Error('Qwen-Prüfsumme fehlt.');return {sha256,sizeBytes:blob.size};
}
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
        (Object.hasOwn(value, 'durable') && (value as RoleJob).durable !== true) ||
        (Object.hasOwn(value, 'eventId') && !validRoleEvent((value as RoleJob).eventId)) ||
        (Object.hasOwn(value, 'resultPath') && (!validRoleEvent((value as RoleJob).eventId) || !validRoleResultPath((value as RoleJob).resultPath))) ||
        (Object.hasOwn(value, 'assetId') && ((value as RoleJob).archived !== true || !validRoleEvent((value as RoleJob).assetId))) ||
        (Object.hasOwn(value, 'archived') && ((value as RoleJob).archived !== true || Object.hasOwn(value, 'eventId'))) ||
        (Object.hasOwn(value,'providerBytes')&&(!validProof((value as RoleJob).providerBytes)||(!(value as RoleJob).archived&&!validRoleEvent((value as RoleJob).eventId))))) throw new Error('Sprachauftrag-Checkpoint ungültig.');
    return { ...((value as RoleJob).durable===true&&{durable:true as const}), ...(Object.hasOwn(value, 'eventId') && { eventId: (value as RoleJob).eventId }), ...(Object.hasOwn(value, 'resultPath') && { resultPath: (value as RoleJob).resultPath }), ...(Object.hasOwn(value, 'archived') && { archived: true as const }), ...(Object.hasOwn(value, 'assetId') && { assetId: (value as RoleJob).assetId }), ...(Object.hasOwn(value,'providerBytes')&&{providerBytes:(value as RoleJob).providerBytes}) };
  }
  return {
    key, read,
    /** Merge only monotonic, exactly identified server evidence. A lost local
     * ACK is recoverable; a contradictory local event remains blocked. */
    restore(job: DurableDirectorRole) {
      if(job.signature!==identity || (job.eventId!==undefined&&!validRoleEvent(job.eventId)) ||
         (job.resultPath!==undefined&&(!job.eventId||!validRoleResultPath(job.resultPath))) ||
         (job.providerBytes!==undefined&&(!validProof(job.providerBytes)||(!job.eventId&&!job.archived))) ||
         (job.archived!==undefined&&(job.archived!==true||!validRoleEvent(job.assetId)||!job.providerBytes||job.eventId!==undefined||job.resultPath!==undefined)) ||
         (job.assetId!==undefined&&!job.archived))throw new Error('Dauerhaftes Qwen-Journal ungültig.');
      const previous=read();
      if(previous&&(previous.eventId&&previous.eventId!==job.eventId&&!job.archived||previous.resultPath&&previous.resultPath!==job.resultPath&&!job.archived||
        previous.archived&&(!job.archived||previous.assetId&&previous.assetId!==job.assetId)||previous.providerBytes&&(!job.providerBytes||!sameProof(previous.providerBytes,job.providerBytes))))throw new Error('Qwen-Journal widerspricht lokalem Auftrag.');
      write({durable:true,...(job.eventId&&{eventId:job.eventId}),...(job.resultPath&&{resultPath:job.resultPath}),...(job.providerBytes&&{providerBytes:job.providerBytes}),...(job.archived&&{archived:true as const,assetId:job.assetId})});
    },
    begin(durable = false) {
      if (read()) throw new Error('Sprachauftrag bereits vorgemerkt. Kein neuer Auftrag gestartet.');
      write(durable?{durable:true}:{});
    },
    accepted(eventId: string) {
      const current = read();
      if (!current || current.archived || current.eventId || !validRoleEvent(eventId)) throw new Error('Sprachauftrag-Bestätigung ungültig.');
      write({ ...current,eventId });
    },
    result(path: string) {
      const current = read();
      if (!current?.eventId || current.archived || !validRoleResultPath(path) ||
          (current.resultPath && current.resultPath !== path)) throw new Error('Sprachauftrag-Ergebnis kann nicht zugeordnet werden.');
      write({ ...current, resultPath: path });
    },
    async confirmBytes(blob:Blob,signal?:AbortSignal) {
      const previous=read();if(!previous?.eventId||previous.archived)throw new Error('Qwen-Auftrag nicht eindeutig bestätigt.');
      const proof=await roleByteProof(blob,signal);signal?.throwIfAborted();
      const current=read();if(!current?.eventId||current.eventId!==previous.eventId||current.resultPath!==previous.resultPath||current.archived||
        (current.providerBytes&&!sameProof(current.providerBytes,proof)))throw new Error('Qwen-Ergebnisbytes wurden verändert. Keine Neuerzeugung.');
      write({...current,providerBytes:proof});
    },
    async verifyDataUrl(url:string,signal?:AbortSignal) {
      const expected=read()?.providerBytes;if(!expected)return; // Historical takes do not acquire invented evidence.
      const prefix='data:audio/wav;base64,';
      if(!url.startsWith(prefix)||url.length>3*1024*1024)throw new Error('Qwen-Archivbytes ungültig.');
      let bytes:Uint8Array<ArrayBuffer>;try{const raw=atob(url.slice(prefix.length));bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));}catch{throw new Error('Qwen-Archivbytes ungültig.');}
      if(!sameProof(expected,await roleByteProof(new Blob([bytes],{type:'audio/wav'}),signal)))throw new Error('Qwen-Archivbytes stimmen nicht mit der gespeicherten Provideraufnahme überein. Keine Neuerzeugung.');
      signal?.throwIfAborted();
      const latest=read()?.providerBytes;if(!latest||!sameProof(latest,expected))throw new Error('Qwen-Nachweis wurde geändert.');
    },
    archived(assetId?: string) {
      if (assetId !== undefined && !validRoleEvent(assetId)) throw new Error('Ungültige archivierte Rollenaufnahme.');
      const current=read();if (!current?.eventId) throw new Error('Sprachauftrag ohne bestätigte Auftrags-ID kann nicht abgeschlossen werden.');
      write({ ...(current.durable&&{durable:true as const}), archived: true, ...(assetId && { assetId }), ...(current.providerBytes&&{providerBytes:current.providerBytes}) });
    },
    clear() {
      const current = read();
      if (!current || current.archived) return;
      if(current.providerBytes)throw new Error('Bestätigte Qwen-Ergebnisbytes bleiben erhalten. Keine Neuerzeugung.');
      const target = store();
      target.removeItem(key);
      if (target.getItem(key) !== null) throw new Error('Sprachauftrag-Checkpoint-Löschung konnte nicht bestätigt werden.');
    },
  };
}
