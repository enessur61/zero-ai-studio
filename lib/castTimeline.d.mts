export interface CastSpan{speakerId:string;startSample:number;endSample:number}
export interface CastPlaybackClock{sampleRate:number;totalSamples:number;spans:CastSpan[];turnIndices?:number[]}
export interface CastTimeline extends CastPlaybackClock{version:1;audioDigest:string}
export function isCastFitOf(clock:CastPlaybackClock,original:CastTimeline):boolean;
type Turn={speakerId:string};
export function castMixSpans(turns:readonly Turn[],lengths:readonly number[],gaps:readonly number[]):CastSpan[];
export function castAudioDigest(url:string):Promise<string|undefined>;
export function readCastTimeline(value:unknown,turns:readonly Turn[]|undefined):CastTimeline|undefined;
export function sameCastTimeline(a:unknown,b:unknown,turns:readonly Turn[]|undefined):boolean;
export function verifyCastTimeline(value:unknown,turns:readonly Turn[]|undefined,url:string,decoded:{duration:number;sampleRate:number;numberOfChannels:number}):Promise<CastTimeline|undefined>;
export function castFrameVoice(timeline:CastPlaybackClock,timing:{durationSec:number;playbackRate:number;sourceOffsetSec?:number},frames:Float32Array,frame:number,fps:number,ids:readonly string[]):{speakerId:string;amplitude:number;focus:number;turnIndex:number;turnProgress:number}|undefined;
export function createCastFitTracker(timeline:CastTimeline,sampleRate:number,sourceLength:number,outputLength:number):{write(offset:number,source:number,length:number,overlap:number):void;finish():CastPlaybackClock|undefined}|undefined;
