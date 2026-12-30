import type {CastPlaybackClock} from './castTimeline.mjs';
export function castActorTrack(...args:Parameters<typeof castActorFrames>):{frames:Float32Array;labels:Int16Array}|undefined;
export function localCastActorId(scene:{characterIds?:readonly string[];imageUrl?:string;videoUrl?:string;speechTurns?:readonly {speakerId:string;text:string}[]},action:string|null,strictClips?:boolean):string|undefined;
export function castActorFrames(clock:CastPlaybackClock,timing:{durationSec:number;playbackRate:number;sourceOffsetSec?:number},raw:Float32Array,fps:number,ids:readonly string[],pcm:{sampleRate:number;length:number;numberOfChannels:number},turns?:readonly {speakerId:string}[]):Float32Array|undefined;
export function localCastMotionMode(localCast:boolean,hasSuppliedClock:boolean,hasVerifiedFrames:boolean):'timed'|'unverified'|'legacy';
