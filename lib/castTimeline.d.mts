export interface CastSpan{speakerId:string;startSample:number;endSample:number}
export interface CastTimeline{version:1;sampleRate:number;totalSamples:number;audioDigest:string;spans:CastSpan[]}
type Turn={speakerId:string};
export function castMixSpans(turns:readonly Turn[],lengths:readonly number[],gaps:readonly number[]):CastSpan[];
export function castAudioDigest(url:string):Promise<string|undefined>;
export function readCastTimeline(value:unknown,turns:readonly Turn[]|undefined):CastTimeline|undefined;
export function sameCastTimeline(a:unknown,b:unknown,turns:readonly Turn[]|undefined):boolean;
export function verifyCastTimeline(value:unknown,turns:readonly Turn[]|undefined,url:string,decoded:{duration:number;sampleRate:number;numberOfChannels:number}):Promise<CastTimeline|undefined>;
export function castFrameVoice(timeline:CastTimeline,timing:{durationSec:number;playbackRate:number;sourceOffsetSec?:number},frames:Float32Array,frame:number,fps:number,ids:readonly string[]):{speakerId:string;amplitude:number;focus:number}|undefined;
