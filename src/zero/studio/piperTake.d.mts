export const PIPER_ROLE_MODEL:string;
export interface PiperTake { cues:[number,number][];length:number;sampleRate:22050;sample:(i:number)=>number }
export function encodePiperTake(data:Float32Array,cues:[number,number][]):Uint8Array;
export function readPiperTake(data:Uint8Array):PiperTake|undefined;
export function piperTakeFromUrl(url:string):PiperTake|undefined;
