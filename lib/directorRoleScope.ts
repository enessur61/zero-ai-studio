import { productionSignature } from './productionSignature.ts';
import { isNarratorDirection, type NarratorDirection } from './narratorDirection.ts';
import { QWEN_ROLE_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import { QWEN_ROLE_MODEL } from '../src/zero/memory/roleTakeIdentity.ts';

export type DirectorRoleScope = { projectId:string; projectVersion:number; projectUpdatedAt:string; speakerId:string; text:string; voice:'Vivian'|'Ryan'; performance?:NarratorDirection };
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
export function readDirectorRoleScope(value:unknown):DirectorRoleScope|undefined {
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const v=value as Record<string,unknown>;
  if(!id(v.projectId)||!id(v.speakerId)||v.speakerId.length>100||typeof v.text!=='string'||!v.text.trim()||v.text.length>QWEN_ROLE_MAX_CHARS||
    (v.voice!=='Vivian'&&v.voice!=='Ryan')||(v.performance!==undefined&&!isNarratorDirection(v.performance))||
    typeof v.projectVersion!=='number'||!Number.isSafeInteger(v.projectVersion)||v.projectVersion<1||typeof v.projectUpdatedAt!=='string'||v.projectUpdatedAt.length>64||!Number.isFinite(Date.parse(v.projectUpdatedAt)))return;
  if(`Qwen:${v.voice}:${v.speakerId}${v.performance?`:${v.performance}`:''}`.length>100)return;
  return {projectId:v.projectId,projectVersion:v.projectVersion,projectUpdatedAt:v.projectUpdatedAt,speakerId:v.speakerId,text:v.text,voice:v.voice,...(v.performance!==undefined&&{performance:v.performance as NarratorDirection})};
}
export function directorRoleSignature(scope:Pick<DirectorRoleScope,'projectId'|'speakerId'|'text'|'voice'|'performance'>) {
  const {projectId,speakerId,text,voice,performance}=scope;
  return productionSignature({projectId,speakerId,text,voice,model:QWEN_ROLE_MODEL,...(performance&&{performance})});
}
export function directorRoleLineSignature(scope:Pick<DirectorRoleScope,'projectId'|'speakerId'|'text'>) {
  return productionSignature({projectId:scope.projectId,speakerId:scope.speakerId,text:scope.text});
}
