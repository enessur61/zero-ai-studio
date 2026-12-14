import type {StudioProject} from '../src/types/zero.ts';
import type {StoredMp4,UnavailableStoredMp4} from './videoExportCheckpoint.ts';
import type {VideoRenderResult} from './localVideoCompositor.ts';
import type {ClipByteIdentity} from './projectVideoDecodeSource.ts';
export interface SourceClipProvenanceEntry extends ClipByteIdentity { readonly sceneId:string; readonly clipId:string; readonly frameCount:number }
export interface SourceClipProvenance {readonly format:1; readonly projectId:string; readonly clips:readonly SourceClipProvenanceEntry[]}
export function readSourceClipProvenance(value:unknown,projectId:string,durationSec:number):SourceClipProvenance|undefined;
export interface AudioByteIdentity { readonly sha256:string; readonly sizeBytes:number }
export function readAudioByteIdentity(value:unknown):AudioByteIdentity|undefined;
export function readVerifiedMusicSource(value:unknown):AudioByteIdentity|undefined;
export interface SourceVoiceIdentity extends AudioByteIdentity { readonly sceneId:string; readonly speechSha256:string }
export interface SourceAudioProvenance {readonly format:1; readonly projectId:string; readonly includeVoices:boolean; readonly voices:readonly SourceVoiceIdentity[]; readonly music:AudioByteIdentity|null}
export function readSourceAudioProvenance(value:unknown,projectId:string):SourceAudioProvenance|undefined;
export function matchesSourceAudioCut(audio:SourceAudioProvenance|undefined,clips:SourceClipProvenance|undefined,hasAudioTrack:boolean):boolean;
export interface DirectorResumeMetadata {intent:string;warnings:string[]}
export interface DirectorResumeSettings {strictClipRun:boolean;localFinish:boolean;switchVoice?:string;voice:string;localRoleFallback:boolean;mixProjectMusic:boolean;sendClipReferences:boolean;sendAudioReferences:boolean;allowOwnServerCpuMp4:boolean}
export function directorResumeIntent(project:StudioProject,settings:DirectorResumeSettings):string|undefined;
export function readDirectorResumeMetadata(value:unknown,fullSceneClipsUsed?:boolean):DirectorResumeMetadata|undefined;
export function sameDirectorExportProject(a:unknown,b:unknown):boolean;
export function matchesDirectorResume(manifest:unknown,project:StudioProject,intent:string|undefined,durationSec:number,requireVoice:boolean):boolean;
export function recoverDirectorExport(project:StudioProject,intent:string|undefined,durationSec:number,requireVoice:boolean,io:{
 read(project:StudioProject,signal?:AbortSignal):Promise<StoredMp4|UnavailableStoredMp4|undefined>;
 restore(stored:StoredMp4,signal?:AbortSignal):Promise<VideoRenderResult>;
 confirm(signal?:AbortSignal):Promise<StudioProject>;
 confirmSourceClips?(project:StudioProject,provenance:SourceClipProvenance,signal?:AbortSignal):Promise<void>;
 confirmSourceAudio?(project:StudioProject,provenance:SourceAudioProvenance,signal?:AbortSignal):Promise<void>;
 confirmMusicSource?(project:StudioProject,proof:AudioByteIdentity,signal?:AbortSignal):Promise<void>;
 release(url:string):void;
 onDecodeFailure?(recovery?:{project:StudioProject;warnings:string[]}&({sourceClipProvenance:SourceClipProvenance;sourceAudioProvenance?:SourceAudioProvenance}|{verifiedMusicSource:AudioByteIdentity})):void;
},signal?:AbortSignal):Promise<{video:VideoRenderResult;project:StudioProject;warnings:string[];sourceClipProvenance?:SourceClipProvenance;sourceAudioProvenance?:SourceAudioProvenance}|undefined>;
