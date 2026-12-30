export const piperModelDigest:string;
export const piperConfigDigest:string;
export function piperLine(text:unknown):boolean;
export function piperSymbols(text:string,ipa:string,map:Record<string,number[]>):{ids:number[],labels:string[]};
export function durationCues(labels:string[],durations:ArrayLike<number>,samples:number):[number,number][];
