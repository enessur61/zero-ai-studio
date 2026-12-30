import type { StudioProject,CharacterProfile } from '../../types/zero.ts';
import type { ContinuitySeries } from '../../types/continuity.ts';
import { readLocalCast,matchesLocalRoleTake,type LocalRoleVoice } from './localCast.ts';
import { resolveLinkedRoleTake } from './roleTakeIdentity.ts';
import { castAudioDigest } from '../../../lib/castTimeline.mjs';
import { isNarrationWav } from '../../../lib/localNarration.ts';
import { readPiperTake } from '../studio/piperTake.mjs';

export type SavedRole={speakerId:string;voice:LocalRoleVoice;name:string;films:StudioProject[]};
export type SavedCast={roles:SavedRole[];issue?:string};
const incomplete='Die Serienbesetzung ist noch nicht vollständig geladen.';
const conflict='Die Zuordnung der gespeicherten Rollen ist widersprüchlich. Bitte prüfe die Besetzung.';
const key=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('de-DE');

/** Read-only projection of an existing local cast. Never choose a different
 * person from name similarity or assume a missing episode has no roles. */
export function seriesRoles(series:Pick<ContinuitySeries,'id'|'ownerId'|'projectIds'>|undefined,
                            projects:readonly StudioProject[],characters:readonly Pick<CharacterProfile,'id'|'name'>[]):SavedCast {
  if(!series?.projectIds.length)return {roles:[]};
  if(!series.ownerId || new Set(series.projectIds).size!==series.projectIds.length)return {roles:[],issue:incomplete};
  const known=new Map<string,StudioProject>();
  const linked=new Set(series.projectIds);
  for(const p of projects)if(linked.has(p.id)) {
    if(p.ownerId!==series.ownerId || known.has(p.id))return {roles:[],issue:incomplete};
    known.set(p.id,p);
  }
  if(known.size!==linked.size)return {roles:[],issue:incomplete};
  const seats=new Map<string,SavedRole>();
  const voices=new Map<LocalRoleVoice,string>();
  const films=[...known.values()].sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt))||a.id.localeCompare(b.id));
  for (const film of films) {
    if(film.directorInput?.localCast===undefined)continue;
    let cast;
    try{cast=readLocalCast(film.directorInput.localCast);}catch{return {roles:[],issue:conflict};}
    for(const {speakerId,voice} of cast) {
      if(speakerId==='narrator')continue;
      const profile=characters.filter(c=>c.id===speakerId);
      if (profile.length!==1 || !profile[0].name?.trim())return {roles:[],issue:incomplete};
      const found=seats.get(speakerId);
      if((found && found.voice!==voice) || (voices.has(voice)&&voices.get(voice)!==speakerId))return {roles:[],issue:conflict};
      const seat=found??{speakerId,name:profile[0].name,voice,films:[] as StudioProject[]};
      seat.films.push(film);
      seats.set(speakerId,seat);
      voices.set(voice,speakerId);
    }
  }
  const roles=[...seats.values()];
  if(new Set(roles.map(r=>key(r.name))).size!==roles.length)return {roles:[],issue:conflict};
  return {roles};
}

export function dialogueNames(idea:string):string[] {
  const names=new Map<string,string>();
  for (const m of idea.matchAll(/^\s*Dialog\s+\[([^\[\]\n]{1,100})\]:[ \t]*\S[^\n]*$/gimu)){
    const name=m[1].trim();
    if (name && !names.has(key(name)))names.set(key(name),name);
  }
  return [...names.values()];
}

export function availablePiperNames(names:readonly string[],cast:SavedCast) {
  if(cast.issue)return [];
  const existing=cast.roles.find(r=>r.voice==='thorsten');
  return names.filter(name=>existing ? key(name)===key(existing.name)
    : !cast.roles.some(r=>key(name)===key(r.name)));
}

type Sample={url:string;text:string;title:string;digest:string};
function recordings(film:StudioProject,role:SavedRole) {
  const result=new Map<string,Sample>();
  for(const scene of film.scenes)for(const t of scene.speechTurns??[]) {
    if(t.speakerId!==role.speakerId || !t.audioAssetId)continue;
    const take=resolveLinkedRoleTake(film.assets,t);
    if(!take?.audioDigest || result.has(take.audioDigest) || !matchesLocalRoleTake(take,t,role.voice))continue;
    result.set(take.audioDigest,{url:take.url,text:t.text,title:film.title,digest:take.audioDigest});
  }
  return result;
}

async function playable(sample:Sample,neural:boolean) {
  if(sample.url.length>3*1024*1024 || await castAudioDigest(sample.url)!==sample.digest)return false;
  try {
    const bytes=Uint8Array.from(atob(sample.url.slice('data:audio/wav;base64,'.length)),c=>c.charCodeAt(0));
    return bytes.length<=2*1024*1024 && isNarrationWav(bytes.buffer) && (!neural || !!readPiperTake(bytes));
  } catch {return false;}
}

/** Prefer a repeated line when available. Compare actual archived waveforms
 * byte for byte. New lines are listening examples, never identity proof. */
export async function savedRoleSamples(role:SavedRole,signal:AbortSignal) {
  signal.throwIfAborted();
  const first=role.films[0],last=role.films.at(-1);
  if(!first || !last || !first.ownerId || first.ownerId!==last.ownerId)return;
  const before=recordings(first,role);
  const recent=first===last?before:recordings(last,role);
  let a=before.values().next().value,b=recent.values().next().value;
  if(!a || !b)return;
  for (const [digest,entry] of recent) {
    const prior=before.get(digest);
    if(prior?.url===entry.url && prior.text===entry.text){a=prior;b=entry;break;}
  }
  if(!await playable(a,role.voice==='thorsten'))return;
  signal.throwIfAborted();
  if((b.url!==a.url || b.digest!==a.digest) && !await playable(b,role.voice==='thorsten'))return;
  signal.throwIfAborted();
  return {samples:first===last?[a]:[a,b],repeated:first!==last && a.url===b.url && a.text===b.text};
}
