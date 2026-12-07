import type {CastPlaybackClock} from './castTimeline.mjs';
export function castCaptionWindows(clock:CastPlaybackClock,timing:{durationSec:number;playbackRate:number;sourceOffsetSec?:number},turns:readonly {speakerId:string;text:string}[],frameCount:number,fps:number):{startFrame:number;endFrame:number;text:string}[]|undefined;
