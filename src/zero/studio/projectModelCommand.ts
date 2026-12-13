import { executeProjectImagePin, readProjectImagePin } from './projectImageDelivery.ts';
import { isGeminiCastVoice, type GeminiCastVoice } from '../../../lib/sceneSpeech.ts';
import { isNarratorDirection, type NarratorDirection } from '../../../lib/narratorDirection.ts';
/** Explicit input only: no automatic project, memory or chat-history export. */
export const STUDIO_MODEL_KIND = 'studio-model-v1' as const;
export type StudioModelMode = 'chat' | 'coding' | 'vision' | 'image' | 'speech';
export type StudioModelCommand = { mode: StudioModelMode; prompt: string; assetId?: string; voice?: GeminiCastVoice; direction?: NarratorDirection };
const assetIdPattern = /^[A-Za-z0-9._:-]{1,128}$/u;
export const MAX_STUDIO_MODEL_SPEECH_BYTES = 2 * 1024 * 1024;
export const MAX_STUDIO_MODEL_SPEECH_CHARS = 500;
export const MAX_STUDIO_MODEL_IMAGE_BYTES = 2 * 1024 * 1024;
export const STUDIO_MODEL_RESULT_HEADER = 'ZERO MODELLERGEBNIS v1';
export function readStudioModelCommand(input: unknown): StudioModelCommand | undefined {
  if (typeof input !== 'string' || input.length > 12000) return;
  try {
    const value = JSON.parse(input) as StudioModelCommand;
    if (!value || !['chat', 'coding', 'vision', 'image', 'speech'].includes(value.mode) || typeof value.prompt !== 'string' ||
        !value.prompt.trim() || value.prompt !== value.prompt.trim() || value.prompt.length > (value.mode === 'vision' ? 2000 : value.mode === 'image' ? 2048 : value.mode === 'speech' ? MAX_STUDIO_MODEL_SPEECH_CHARS : 8000) ||
        /[\u0000\u000b\u000c]/u.test(value.prompt) ||
        (value.mode === 'vision' ? typeof value.assetId !== 'string' || !assetIdPattern.test(value.assetId) : value.assetId !== undefined)) return;
    if (value.mode === 'speech' ? !isGeminiCastVoice(value.voice) || !isNarratorDirection(value.direction) : value.voice !== undefined || value.direction !== undefined) return;
    const canonical = { mode: value.mode, prompt: value.prompt, ...(value.mode === 'vision' && { assetId: value.assetId }), ...(value.mode === 'speech' && { voice: value.voice, direction: value.direction }) };
    if (JSON.stringify(canonical) !== input) return;
    return canonical;
  } catch { return; }
}
export function encodeStudioModelCommand(mode: StudioModelMode, prompt: string, assetId?: string, speech?: { voice: GeminiCastVoice; direction: NarratorDirection }): string | undefined {
  const encoded = JSON.stringify({ mode, prompt: prompt.trim(), ...(mode === 'vision' && { assetId }), ...(mode === 'speech' && { voice: speech?.voice, direction: speech?.direction }) });
  return readStudioModelCommand(encoded) ? encoded : undefined;
}
export function readStudioModelResult(text: string): { modelId: string; mode: StudioModelMode; answer: string } | undefined {
  if (typeof text !== 'string' || text.length > 32000) return;
  const match = /^ZERO MODELLERGEBNIS v1\nModell: ([A-Za-z0-9._:/-]{1,160})\nAufgabe: (chat|coding|vision)\n\n([\s\S]+)$/u.exec(text);
  if (!match || !match[3].trim() || match[3] !== match[3].trim() || /\u0000/u.test(match[3])) return;
  return { modelId: match[1], mode: match[2] as StudioModelMode, answer: match[3] };
}

export type PersistentStudioOrderMode = StudioModelMode | 'score' | 'sfx';
type OrderProject = Pick<import('../../types/zero.ts').StudioProject, 'id' | 'ownerId' | 'version' | 'updatedAt' | 'assets'>;
export type PersistentStudioOrderRequest = { projectId: string; projectVersion: number; projectUpdatedAt: string;
  workflow: 'studio-model-v1' | 'studio-score-v1' | 'scene-sfx-v1'; query?: string; confirmedModel?: true };

export type StudioModelImageIdentity = readonly [string, string, number, string];
/** Existing v1 model-job identity, shared byte-for-byte with the server. */
export function studioModelPlanIdentity(project: OrderProject, query: string, imageIdentity?: StudioModelImageIdentity) {
  return [STUDIO_MODEL_KIND, project.ownerId, project.id, project.version, project.updatedAt, query, imageIdentity];
}
/** Derive the exact generic model run ID before dispatch, without sending
 * another request or exposing the private prompt in the server response. */
export async function expectedPersistentStudioModelRunId(project: OrderProject, request: PersistentStudioOrderRequest): Promise<string | undefined> {
  if (request.workflow !== STUDIO_MODEL_KIND) return undefined;
  const command = readStudioModelCommand(request.query);
  if (!project.ownerId || !command || typeof request.query !== 'string' || request.confirmedModel !== true ||
      project.id !== request.projectId || project.version !== request.projectVersion || project.updatedAt !== request.projectUpdatedAt || !globalThis.crypto?.subtle) {
    throw new Error('Modellauftragsidentität nicht bestätigt. Kein Auftrag gestartet.');
  }
  let imageIdentity: StudioModelImageIdentity | undefined;
  if (command.mode === 'vision') {
    const pin = readProjectImagePin(await executeProjectImagePin(project, `Archivbild: ${command.assetId}`));
    imageIdentity = [pin.assetId, pin.mime, pin.byteLength, pin.sha256];
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(studioModelPlanIdentity(project, request.query, imageIdentity))));
  return `model-${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Reuse the existing project-review endpoint; never attach chat history,
 * arbitrary project metadata or a provider/model chosen by untrusted text. */
export function preparePersistentStudioOrder(project: OrderProject | undefined, mode: PersistentStudioOrderMode,
  prompt: string, assetId?: string, speech?: { voice: GeminiCastVoice; direction: NarratorDirection }): { request: PersistentStudioOrderRequest; consentKey: string } | undefined {
  if (!project?.ownerId || !assetIdPattern.test(project.id) || !Number.isSafeInteger(project.version) || project.version < 1 ||
      typeof project.updatedAt !== 'string' || !Number.isFinite(Date.parse(project.updatedAt))) return;
  const base = { projectId: project.id, projectVersion: project.version, projectUpdatedAt: project.updatedAt };
  let request: PersistentStudioOrderRequest;
  if (mode === 'score' || mode === 'sfx') request = { ...base, workflow: mode === 'score' ? 'studio-score-v1' : 'scene-sfx-v1' };
  else {
    if (mode === 'vision') {
      if (!Array.isArray(project.assets)) return;
      const matches = project.assets.filter(asset => asset.id === assetId);
      if (matches.length !== 1 || matches[0].type !== 'image' || !/^data:image\/(?:png|jpeg|webp);base64,/u.test(matches[0].url)) return;
    }
    const query = encodeStudioModelCommand(mode, prompt, assetId, speech);
    if (!query) return;
    request = { ...base, workflow: STUDIO_MODEL_KIND, query, confirmedModel: true };
  }
  return { request, consentKey: JSON.stringify([project.ownerId, request]) };
}
/** An acknowledgement is not media acceptance. The Task Center still checks
 * the persisted bytes with its existing delivery API. */
export function readPersistentStudioOrderAck(value: unknown, request: PersistentStudioOrderRequest, ownerId: string, expectedRunId?: string): { runId: string; status: 'geplant' | 'läuft' | 'abgeschlossen' | 'fehler' | 'abgebrochen' } | undefined {
  if (!value || typeof value !== 'object' || !ownerId ||
      (request.workflow === STUDIO_MODEL_KIND ? typeof expectedRunId !== 'string' || !/^model-[a-f0-9]{64}$/u.test(expectedRunId) : expectedRunId !== undefined)) return;
  const run = (value as {run?: import('../../types/zero.ts').AutomationRun}).run;
  if (!run || typeof run.id !== 'string' || !assetIdPattern.test(run.id) || !['geplant','läuft','abgeschlossen','fehler','abgebrochen'].includes(run.status) ||
      (expectedRunId !== undefined && run.id !== expectedRunId) || run.execution?.ownerId !== ownerId || run.execution.kind !== request.workflow || run.execution.projectId !== request.projectId || run.execution.projectVersion !== request.projectVersion || run.execution.projectUpdatedAt !== request.projectUpdatedAt) return;
  return { runId: run.id, status: run.status as 'geplant' | 'läuft' | 'abgeschlossen' | 'fehler' | 'abgebrochen' };
}


// A single explicitly confirmed selection in the existing delivery workflow.
export const MAX_STUDIO_MEDIA_BATCH = 8;
export type StudioMediaBatchItem = { runId: string; format: 'jpg' | 'wav'; sha256: string; historicalSource?: true; roleTarget?: { sceneId: string; turnIndex: number } };
export type StudioMediaBatchRequest = { confirmed: true; projectId: string; projectVersion: number; projectUpdatedAt: string; items: StudioMediaBatchItem[] };
export type StudioMediaBatchSelection = { result: import('../../types/zero.ts').StudioDeliverySummary; roleTarget?: StudioMediaBatchItem['roleTarget'] };
export function prepareStudioMediaBatch(project: OrderProject | undefined, selections: readonly StudioMediaBatchSelection[]): StudioMediaBatchRequest | undefined {
  if (!project?.ownerId || !assetIdPattern.test(project.id) || !Number.isSafeInteger(project.version) || project.version < 1 || !Number.isFinite(Date.parse(project.updatedAt)) ||
    selections.length < 2 || selections.length > MAX_STUDIO_MEDIA_BATCH) return;
  const items: StudioMediaBatchItem[] = [];
  const runs = new Set<string>(), roles = new Set<string>();
  for (const {result, roleTarget} of selections) {
    if (result.kind !== STUDIO_MODEL_KIND || (result.historical !== undefined && result.historical !== true) || !assetIdPattern.test(result.runId) || runs.has(result.runId) || result.files.length !== 1) return;
    const file = result.files[0];
    if ((file.format !== 'jpg' && file.format !== 'wav') || !/^[a-f0-9]{64}$/u.test(file.sha256) ||
      !Number.isSafeInteger(file.byteLength) || file.byteLength < 1 || file.byteLength > MAX_STUDIO_MODEL_IMAGE_BYTES) return;
    if (roleTarget) {
      if (file.format !== 'wav' || !assetIdPattern.test(roleTarget.sceneId) || !Number.isSafeInteger(roleTarget.turnIndex) || roleTarget.turnIndex < 0) return;
      const key = JSON.stringify([roleTarget.sceneId,roleTarget.turnIndex]);
      if (roles.has(key)) return;
      roles.add(key);
    }
    runs.add(result.runId);
    items.push({runId:result.runId,format:file.format,sha256:file.sha256,...(result.historical && {historicalSource:true as const}),...(roleTarget && {roleTarget:{sceneId:roleTarget.sceneId,turnIndex:roleTarget.turnIndex}})});
  }
  items.sort((a,b)=>a.runId<b.runId?-1:a.runId>b.runId?1:0);
  return {confirmed:true,projectId:project.id,projectVersion:project.version,projectUpdatedAt:project.updatedAt,items};
}
