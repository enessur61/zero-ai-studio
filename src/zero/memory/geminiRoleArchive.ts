import { zeroPreAdmissionDelay, waitZeroAdmission } from '../../../lib/api.ts';
import { productionSignature } from '../../../lib/productionSignature.ts';
import { hasAudioDataUrl } from '../core/mediaContracts.ts';
import { withDirectorClipJobLock } from '../kernel/productionLock.ts';

// Keep the existing project asset format and signed scene speech identity.
// This archive stores individual takes before the scene mixer consumes them.
const MODEL = 'gemini-3.8-flash-lite-tts';
const MAX_TAKE = 3 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
interface Take { id: string; type: string; url: string; modelId?: string; sourceText?: string; voiceLabel?: string }
interface Project { id: string; version: number; status: string; directorVoice?: string; assets: readonly Take[]; snapshots?: readonly { state?: { assets?: readonly Take[] } }[] }
interface Input { projectId: string; speakerId: string; text: string; spoken: string; voice: string; direction?: string }
interface NewTake { type: 'audio'; title: string; url: string; modelId: string; sourceText: string; voiceLabel: string }
interface IO<P extends Project> {
  current(): P;
  refresh(signal?: AbortSignal): Promise<P>;
  ready(signal?: AbortSignal): Promise<void>;
  synthesize(signal?: AbortSignal, idempotencyKey?: string): Promise<string>;
  onDeferred?(delayMs: number): void;
  /** Testable, abortable local waiting; no external scheduler. */
  wait?(delayMs: number, signal?: AbortSignal): Promise<void>;
  now?(): number;
  validate(url: string, signal?: AbortSignal): Promise<boolean>;
  save(asset: NewTake, signal?: AbortSignal): Promise<{ project: P; asset: Take }>;
  accept(project: P): void;
  storage?: Store;
  pendingAudio?: Map<string, string>;
}

/** No raw text or recording in the reservation; exact speaker, authored and
 * expanded text, model voice and performance all contribute to the identity. */
export async function geminiRoleArchiveLabel(input: Input): Promise<string> {
  if (!input.projectId || !/^[\w-]{1,100}$/.test(input.speakerId) || !input.text.trim() || input.text.length > 5000 ||
      !input.spoken.trim() || input.spoken.length > 5000 || !['Kore','Charon','Puck','Fenrir','Zephyr'].includes(input.voice)) throw new Error('Ungültige Gemini-Rollenidentität.');
  const hash = await productionSignature({model:MODEL, projectId:input.projectId, speakerId:input.speakerId, text:input.text, spoken:input.spoken, voice:input.voice, direction:input.direction ?? null});
  return 'GeminiRole:v1:' + hash;
}

function validWav(url: string) { return url.length <= MAX_TAKE && url.startsWith('data:audio/wav;base64,') && hasAudioDataUrl(url); }
function matchingTake(assets: readonly Take[], label: string, text: string): Take | undefined {
  const matches = assets.filter(a=>a.voiceLabel===label);
  if (!matches.length) return undefined;
  const first = matches[0];
  if (matches.some(a=>a.type!=='audio'||a.modelId!==MODEL||a.sourceText!==text||a.url!==first.url||!validWav(a.url)) ||
      assets.some(a=>(a.id===first.id||a.url===first.url)&&(a.type!=='audio'||a.modelId!==MODEL||a.sourceText!==text||a.voiceLabel!==label||a.url!==first.url))) {
    throw new Error('Widersprüchliche Gemini-Rollenaufnahme. Keine automatische Neuerzeugung.');
  }
  return first;
}

function assertCapacity(project: Project) {
  if (project.assets.length >= 200) throw new Error('Projekt-Assetlimit erreicht. Kein neuer Sprachauftrag.');
  // Match the existing server cap, reserving room for one bounded take before
  // consuming quota. Use per-asset sizes rather than cloning the whole project.
  const encoder = new TextEncoder();
  let bytes = MAX_TAKE + 4096;
  for (const assets of [project.assets,...(project.snapshots??[]).map(s=>s.state?.assets??[])]) {
    bytes += 2;
    for (const asset of assets) bytes += encoder.encode(JSON.stringify(asset)).length + 1;
    if (bytes > MAX_ASSET_BYTES) throw new Error('Nicht genügend Platz im vorhandenen Projektarchiv. Kein neuer Sprachauftrag.');
  }
}

function deferredUntil(state: string | null): number | undefined {
  if (!state?.startsWith('deferred:')) return undefined;
  const time = Number(state.slice('deferred:'.length));
  return Number.isSafeInteger(time) && time > 0 ? time : undefined;
}


/** Reuse durable exact recordings, not React memory. A lost response or failed
 * save is not proof of a rejected synthesis; its reservation is never retried
 * automatically. Same-browser coordination only; server quota gates still apply. */
export async function archiveGeminiRoleTake<P extends Project>(input: Input, io: IO<P>, allowSynthesis: boolean, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const label = await geminiRoleArchiveLabel(input);
  const key = 'zero:gemini-role:v1:' + label.slice('GeminiRole:v1:'.length);
  return withDirectorClipJobLock(key, async()=>{
    const check = () => signal?.throwIfAborted();
    const initial = io.current();
    function assertProject(p: P) {
      if (p.id!==input.projectId||p.version!==initial.version||p.directorVoice!=='gemini') throw new Error('Projekt oder Rollenregie wurde geändert. Episode neu öffnen.');
    }
    async function reviewed(asset: Take) {
      check();
      if (!await io.validate(asset.url,signal)) throw new Error('Archivierte Gemini-Rollenaufnahme ist nicht hörbar. Keine automatische Neuerzeugung.');
      check(); return asset.url;
    }
    check(); assertProject(initial);
    const prior = matchingTake(initial.assets,label,input.text);
    if (prior) { const url = await reviewed(prior); io.pendingAudio?.delete(key); return url; }
    if (!allowSynthesis||initial.status==='Exportiert') throw new Error('Keine passende archivierte Gemini-Rollenaufnahme. Keine neue Synthese freigegeben.');
    const store = io.storage ?? globalThis.localStorage;
    if (!store) throw new Error('Sprachauftrag kann nicht gesichert werden.');
    let url: string | undefined;
    let state = store.getItem(key);
    const now = io.now ?? Date.now;
    const write = (value: string) => {
      store.setItem(key, value);
      if (store.getItem(key) !== value) throw new Error('Sprachauftrag-Checkpoint nicht best\u00e4tigt.');
    };
    const refresh = async () => {
      const refreshed = await io.refresh(signal); check(); assertProject(refreshed);
      if (refreshed.status === 'Exportiert') throw new Error('Exportiertes Projekt bleibt unver\u00e4ndert.');
      return refreshed;
    };
    if (state !== null) {
      const refreshed = await refresh();
      const recovered = matchingTake(refreshed.assets,label,input.text);
      if (recovered) {
        const result = await reviewed(recovered); io.accept(refreshed); io.pendingAudio?.delete(key); return result;
      }
      url = io.pendingAudio?.get(key);
      if (!url && deferredUntil(state) === undefined) throw new Error('Vorheriger Gemini-Sprachauftrag unbest\u00e4tigt oder Aufnahme fehlt. Kein automatischer Neuversuch.');
      assertCapacity(refreshed);
      if (!url) io.accept(refreshed);
    }
    if (url === undefined) {
      // A new role-specific key is stable across page reloads. Legacy reserved
      // tombstones remain blocked; never guess their original request key.
      const requestKey = 'zero-gemini-role-' + label.slice('GeminiRole:v1:'.length);
      for (let attempt = 0; ; attempt++) {
        const due = deferredUntil(state);
        if (due !== undefined) {
          const delay = Math.max(0, due - now());
          if (delay > 61_000) throw new Error('Gemini-Wartezeit nicht plausibel. Episode erneut pr\u00fcfen.');
          if (delay) { io.onDeferred?.(delay); await (io.wait ?? waitZeroAdmission)(delay, signal); }
          check();
          const refreshed = await refresh();
          const recovered = matchingTake(refreshed.assets,label,input.text);
          if (recovered) { const result = await reviewed(recovered); io.accept(refreshed); return result; }
          assertCapacity(refreshed); io.accept(refreshed);
        } else assertCapacity(initial);
        await io.ready(signal); check();
        if (store.getItem(key) !== state) throw new Error('Sprachauftrag bereits vorgemerkt.');
        write('reserved');
        check();
        try {
          url = await io.synthesize(signal, requestKey);
        } catch (error) {
          const delay = zeroPreAdmissionDelay(error);
          if (delay === undefined) throw error; // timeout/unknown/replay remains reserved
          state = 'deferred:' + (now() + delay);
          write(state); // store definitive non-admission before waiting or returning
          check();
          if (attempt >= 1) throw error; // bounded: at most one automatic re-admission
          continue;
        }
        if (validWav(url) && io.pendingAudio) {
          if (io.pendingAudio.size >= 4) io.pendingAudio.delete(io.pendingAudio.keys().next().value!);
          io.pendingAudio.set(key,url);
        }
        check();
        break;
      }
    }
    if (!validWav(url)||!await io.validate(url,signal)) throw new Error('Gemini lieferte keine gültige hörbare Rollenaufnahme.');
    check();
    const saved = await io.save({type:'audio',title:'Gemini '+input.voice+' · '+input.text.slice(0,60),url,modelId:MODEL,sourceText:input.text,voiceLabel:label},signal);
    check(); assertProject(saved.project);
    const confirmed = matchingTake(saved.project.assets,label,input.text);
    if (!confirmed||confirmed.id!==saved.asset.id||confirmed.url!==url) throw new Error('Gemini-Rollenaufnahme nicht im Projekt bestätigt.');
    io.accept(saved.project);
    io.pendingAudio?.delete(key);
    // Retain the tombstone even after save: a missing/deleted archive is not
    // permission to issue the same request again after reload.
    return url;
  },signal);
}
