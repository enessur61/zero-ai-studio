export const MAX_BVH_BYTES: number;
interface BvhJoint {name:string;parent:number;rest:number[];order:string[];channel:number}
export interface BvhClip {joints:BvhJoint[];frames:number;frameTime:number;channels:number;values:Float64Array}
export function parseBvh(text:string):BvhClip;
export function sampleBvh(clip:BvhClip,progress:number):{rotation:number[];position:number[]}[];
export function bvhToBodyCue(text:string):{cue:string;frames:number;durationSec:number;keyframes:number};
export function canAttachBvh(scene: {characterIds?:string[];videoUrl?:string;imageUrl?:string;videoPrompt:string},project:{directorMode?:string;assets:{type:string}[]} | undefined):boolean;
export function attachBvhCue(prompt:string,cue:string):string;

export function bvhToDenseBodyCue(text:string,maxCueChars?:number):{cue:string;frames:number;durationSec:number;keyframes:number;channels:14|26};
