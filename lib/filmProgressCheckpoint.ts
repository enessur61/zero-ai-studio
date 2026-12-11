/** Best-effort, project-bound observation checkpoint. Not an execution queue.
 * Only fixed stage names and numeric progress are retained, never prompt text,
 * provider URLs, labels, consent, audio, images, credentials or retry authority. */
export const FILM_PROGRESS_KEY = 'zero:studio-session:v1:film-progress-v1';
const LABELS = {
  preflight:'Produktionsschnittstellen geprüft / in Prüfung',
  script:'Drehbuch und Szenenplanung',
  images:'Szenenbilder',
  voiceover:'Sprachproduktion',
  video:'KI-Szenenclips',
  saving:'Medien und Export sichern',
  rendering:'Schnitt und Rendering',
  complete:'MP4 zuletzt als geprüft gemeldet; erneut verifizieren',
  interrupted:'Produktion zuletzt unterbrochen',
} as const;
type Stage=keyof typeof LABELS;
export interface FilmProgressObservation {percent:number;label:string;stage?:string}
export interface FilmProgressIdentity {projectId:string;ownerId:string}
const MAX_EVENTS=60;
const MAX_BYTES=8192;
function validIdentity(value:FilmProgressIdentity):boolean {
  return Boolean(value.projectId&&value.ownerId&&value.projectId.length<=256&&value.ownerId.length<=256);
}
function stageName(value:unknown):value is Stage {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(LABELS,value);
}
function sanitize(events:readonly FilmProgressObservation[]) {
  const items:{stage:Stage;percent:number}[]=[];
  for(const event of events.slice(-MAX_EVENTS)) {
    if(!event||!stageName(event.stage)||!Number.isFinite(event.percent)||event.percent<0||event.percent>100)continue;
    const next={stage:event.stage,percent:Math.round(event.percent)};
    if(items.at(-1)?.stage===next.stage)items[items.length-1]=next;
    else items.push(next);
  }
  return items;
}
export function saveFilmProgressObservation(storage:Pick<Storage,'setItem'>|undefined,identity:FilmProgressIdentity,events:readonly FilmProgressObservation[]):boolean {
  if(!storage||!validIdentity(identity))return false;
  const stages=sanitize(events);
  if(!stages.length)return false;
  try {const serialized=JSON.stringify({version:1,projectId:identity.projectId,ownerId:identity.ownerId,stages});if(serialized.length>MAX_BYTES)return false;storage.setItem(FILM_PROGRESS_KEY,serialized);return true;}catch{return false;}
}
export function readFilmProgressObservation(storage:Pick<Storage,'getItem'>|undefined,identity:FilmProgressIdentity):FilmProgressObservation[] {
  if(!storage||!validIdentity(identity))return [];
  try {
    const raw=storage.getItem(FILM_PROGRESS_KEY);
    if(!raw||raw.length>MAX_BYTES)return [];
    const item=JSON.parse(raw);
    if(!item||item.version!==1||item.projectId!==identity.projectId||item.ownerId!==identity.ownerId||!Array.isArray(item.stages)||item.stages.length>MAX_EVENTS)return [];
    if(item.stages.some((event:unknown)=>!event||typeof event!=='object'||!('stage' in event)||!stageName(event.stage)||!('percent' in event)||typeof event.percent!=='number'||!Number.isFinite(event.percent)||event.percent<0||event.percent>100))return [];
    return sanitize(item.stages).map(event=>({...event,label:'Letzte Meldung: '+LABELS[event.stage]}));
  }catch{return [];}
}
export function clearFilmProgressObservation(storage:Pick<Storage,'removeItem'>|undefined):void {try{storage?.removeItem(FILM_PROGRESS_KEY);}catch{/* Best effort. */}}
export function filmProgressStorage():Storage|undefined {try{return typeof window==='undefined'?undefined:window.localStorage;}catch{return undefined;}}
