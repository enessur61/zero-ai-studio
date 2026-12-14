import { productionSignature, productionMediaDigest } from './productionSignature.ts';
import { isNarratorDirection, type NarratorDirection } from './narratorDirection.ts';
import { QWEN_ROLE_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import { QWEN_ROLE_MODEL, matchesQwenRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';

import type { FilmSpeechTurn, ProjectAsset } from '../src/types/zero.ts';

export type DirectorManualRoleScope = { sceneId: string; turnIndex: number; previousAssetId: string };
export type DirectorRoleScope = { projectId:string; projectVersion:number; projectUpdatedAt:string; speakerId:string; text:string; voice:'Vivian'|'Ryan'; performance?:NarratorDirection; manualScope?:DirectorManualRoleScope };
export type DirectorRoleProof = {sha256:string;sizeBytes:number};
export type DurableDirectorRole = {signature:string;eventId?:string;resultPath?:string;providerBytes?:DirectorRoleProof;archived?:true;assetId?:string};
export const QWEN_ROLE_ORIGIN='https://qwen-qwen3-tts.hf.space';
export const QWEN_ROLE_CALL=QWEN_ROLE_ORIGIN+'/gradio_api/call/generate_custom_voice';
export const MAX_ROLE_WAV_BYTES=2*1024*1024;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[\w-]{1,128}$/u.test(v);
export const roleDigest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v);
export function validDirectorRoleProof(v:unknown):v is DirectorRoleProof {
  const p=v as Partial<DirectorRoleProof>|undefined;
  return Boolean(p&&roleDigest(p.sha256)&&Number.isSafeInteger(p.sizeBytes)&&p.sizeBytes!>=44&&p.sizeBytes!<=MAX_ROLE_WAV_BYTES);
}
export function readDirectorManualRoleScope(value:unknown):DirectorManualRoleScope|undefined {
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const v=value as Record<string,unknown>;
  if(!id(v.sceneId)||typeof v.turnIndex!=='number'||!Number.isSafeInteger(v.turnIndex)||v.turnIndex<0||v.turnIndex>=12||!(v.previousAssetId===''||id(v.previousAssetId)))return;
  return {sceneId:v.sceneId,turnIndex:v.turnIndex,previousAssetId:v.previousAssetId};
}
export function readDirectorRoleScope(value:unknown):DirectorRoleScope|undefined {
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const v=value as Record<string,unknown>;
  if(!id(v.projectId)||!id(v.speakerId)||v.speakerId.length>100||typeof v.text!=='string'||!v.text.trim()||v.text.length>QWEN_ROLE_MAX_CHARS||
    (v.voice!=='Vivian'&&v.voice!=='Ryan')||(v.performance!==undefined&&!isNarratorDirection(v.performance))||
    typeof v.projectVersion!=='number'||!Number.isSafeInteger(v.projectVersion)||v.projectVersion<1||typeof v.projectUpdatedAt!=='string'||v.projectUpdatedAt.length>64||!Number.isFinite(Date.parse(v.projectUpdatedAt)))return;
  if(`Qwen:${v.voice}:${v.speakerId}${v.performance?`:${v.performance}`:''}`.length>100)return;
  const manualScope=readDirectorManualRoleScope(v.manualScope);
  if(v.manualScope!==undefined&&!manualScope)return;
  return {projectId:v.projectId,projectVersion:v.projectVersion,projectUpdatedAt:v.projectUpdatedAt,speakerId:v.speakerId,text:v.text,voice:v.voice,...(v.performance!==undefined&&{performance:v.performance as NarratorDirection}),...(manualScope&&{manualScope})};
}
export function directorRoleSignature(scope:Pick<DirectorRoleScope,'projectId'|'speakerId'|'text'|'voice'|'performance'|'manualScope'>) {
  const {projectId,speakerId,text,voice,performance,manualScope}=scope;
  return productionSignature({projectId,speakerId,text,voice,model:QWEN_ROLE_MODEL,...(performance&&{performance}),...(manualScope&&{manualScope})});
}
export function directorRoleLineSignature(scope:Pick<DirectorRoleScope,'projectId'|'speakerId'|'text'>) {
  return productionSignature({projectId:scope.projectId,speakerId:scope.speakerId,text:scope.text});
}

/** Original Qwen receipts are consistency evidence, never authority to dispatch.
 * Automatic series copies retain their source project identity. Manual takes
 * belong to the exact authored slot, and cannot be copied to another episode. */
export async function assertDurableRoleTake(asset:ProjectAsset,turn:FilmSpeechTurn,context:{projectId:string;sceneId:string;turnIndex:number}|undefined,signal?:AbortSignal):Promise<void>{
  const receipt=asset.studioDelivery;
  if(!receipt||(receipt.manualScope===undefined&&!(typeof receipt.runId==='string'&&receipt.runId.startsWith('role-'))))return;
  const manualScope=readDirectorManualRoleScope(receipt.manualScope);
  const voice=/^Qwen:(Vivian|Ryan):/u.exec(asset.voiceLabel??'')?.[1] as DirectorRoleScope['voice']|undefined;
  if((receipt.manualScope!==undefined&&(!manualScope||!context||receipt.projectId!==context.projectId||manualScope.sceneId!==context.sceneId||manualScope.turnIndex!==context.turnIndex))||
    !id(receipt.projectId)||typeof receipt.runId!=='string'||!Number.isSafeInteger(receipt.projectVersion)||receipt.projectVersion<1||!Number.isFinite(Date.parse(receipt.projectUpdatedAt))||receipt.kind!=='studio-model-v1'||!voice||!matchesQwenRoleTake(asset,turn,voice)||!roleDigest(receipt.sha256))throw new Error('Qwen-Aufnahme gehört nicht zur bestätigten Szenenrolle.');
  const signature=await directorRoleSignature({projectId:receipt.projectId,speakerId:turn.speakerId,text:turn.text,voice,performance:turn.performance,manualScope});
  if(!new RegExp('^role-'+signature+'-[a-f0-9-]{36}$','u').test(receipt.runId)||asset.url.length>3*1024*1024)throw new Error('Qwen-Rollen-Nachweis ungültig.');
  let bytes:Uint8Array<ArrayBuffer>;try{const raw=atob(asset.url.slice('data:audio/wav;base64,'.length));bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));}catch{throw new Error('Qwen-Archivbytes ungültig.');}
  if(bytes.length<44||bytes.length>MAX_ROLE_WAV_BYTES||await productionMediaDigest(new Blob([bytes],{type:'audio/wav'}),signal)!==receipt.sha256)throw new Error('Qwen-Archivbytes wurden verändert.');
  signal?.throwIfAborted();
}
