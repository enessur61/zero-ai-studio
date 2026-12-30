type Vec3=[number,number,number];
export interface EnsembleRole{id:string;context:string}
export interface EnsemblePlan{mode:'dialog'|'begegnung'|'kontakt';roles:EnsembleRole[];blocking?:'diagonal'|'trennung'|'handkontakt'|'gemeinsam'}
export interface EnsembleActor extends EnsembleRole{x:number;z:number;feet:[Vec3,Vec3];yaw:number;gaze:number;stride?:number}
export interface EnsembleVoice{speakerId:string;amplitude:number;focus?:number;turnIndex?:number;turnProgress?:number;direction?:string;mouthShape?:{width:number;opening:number};shot?:{actorId:string;progress:number};harborResponseSec?:number}
export function selectEnsembleSpatialInteraction(authored:string,mutualApproach:boolean):'trennung'|'handkontakt'|null|undefined;
export function compileEnsemble(context:string,ids:readonly string[]|undefined,action:string|null):EnsemblePlan|undefined;
export function ensembleAt(plan:EnsemblePlan|undefined,progress:number,durationSec?:number):EnsembleActor[];
export function ensembleCamera(actors:EnsembleActor[],voice?:EnsembleVoice):{eye:Vec3;target:Vec3};
export function ensembleSingleSpeaker(scene:{characterIds?:readonly string[];speechTurns?:readonly {speakerId:string;text:string}[];audioDataUrl?:string;voiceover?:{modelId:string;castSignature?:string;sourceText:string}},signature:string,spoken:string,castModel:string):string|undefined;
export function stageCharacterLook(id:string):{jacket:string;trim:Vec3;hair:Vec3;cut:number;stature:number};
export function ensembleAccent(id:string):string;

export function ensembleListener(actor:EnsembleActor|undefined,voice:EnsembleVoice|undefined,progress:number):number;
export function ensembleHandTarget(plan:EnsemblePlan|undefined,placement:EnsembleActor|undefined,armIndex:number,progress:number,start:Vec3,target:Vec3,durationSec?:number):Vec3|undefined;
export function ensembleExpression(voice:EnsembleVoice|undefined,actorId:string|undefined):number;
