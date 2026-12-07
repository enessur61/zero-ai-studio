export function castSpeechLevel(samples:Float32Array,sampleRate:number):number|undefined;
export function castRoleTrims(turns:readonly {speakerId:string}[],levels:readonly (number|undefined)[],peakGains:readonly number[],directions:readonly (string|undefined)[]):number[];
