import type {StudioProject} from '../src/types/zero.ts';
import type {StoredMp4} from './videoExportCheckpoint.ts';
import type {VideoRenderResult} from './localVideoCompositor.ts';
export interface DirectorResumeMetadata {intent:string;warnings:string[]}
export interface DirectorResumeSettings {strictClipRun:boolean;localFinish:boolean;switchVoice?:string;voice:string;localRoleFallback:boolean;mixProjectMusic:boolean;sendClipReferences:boolean;sendAudioReferences:boolean;allowOwnServerCpuMp4:boolean}
export function directorResumeIntent(project:StudioProject,settings:DirectorResumeSettings):string|undefined;
export function readDirectorResumeMetadata(value:unknown,fullSceneClipsUsed?:boolean):DirectorResumeMetadata|undefined;
export function sameDirectorExportProject(a:unknown,b:unknown):boolean;
export function matchesDirectorResume(manifest:unknown,project:StudioProject,intent:string|undefined,durationSec:number,requireVoice:boolean):boolean;
export function recoverDirectorExport(project:StudioProject,intent:string|undefined,durationSec:number,requireVoice:boolean,io:{
 read(project:StudioProject,signal?:AbortSignal):Promise<StoredMp4|undefined>;
 restore(stored:StoredMp4,signal?:AbortSignal):Promise<VideoRenderResult>;
 confirm(signal?:AbortSignal):Promise<StudioProject>;
 release(url:string):void;
 onDecodeFailure?():void;
},signal?:AbortSignal):Promise<{video:VideoRenderResult;project:StudioProject;warnings:string[]}|undefined>;
