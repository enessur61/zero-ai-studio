import { compareSeriesEpisodes, inspectSeriesEpisodeNumber, isEpisodeHeader, readSeriesEpisodeNumber, readSeriesTitle,
  SERIES_TITLE_LIMIT, type SeriesEpisodeNumber } from './seriesEpisode.ts';

export const ARC_PHASES = ['Auslöser','Wendepunkt','Auflösung'] as const;
export type StoryBeat = SeriesEpisodeNumber & { text:string };
export interface StoryArc { title:string; beats:StoryBeat[] }
export interface SeriesPlan { revision:number; arcs:StoryArc[] }

// PostgreSQL JSONB may return fields in a different order.
export function sameSeriesPlan(a:SeriesPlan,b:SeriesPlan):boolean {
  return a.revision===b.revision && a.arcs.length===b.arcs.length && a.arcs.every((arc,i)=>{
    const other=b.arcs[i];
    return arc.title===other.title && arc.beats.length===other.beats.length &&
      arc.beats.every((beat,n)=>compareSeriesEpisodes(beat,other.beats[n])===0 && beat.text===other.beats[n].text);
  });
}
type Film = { id:string; status:string; directorInput?:{idea?:string} };
type Series = { id:string; title:string; projectIds:readonly string[]; plan?:SeriesPlan };
type EpisodeStatus = 'planned'|'started'|'occupied'|'ambiguous';
export type ScheduledEpisode = SeriesEpisodeNumber & {
  beats:Array<{arc:number;phase:number;text:string}>;
  status:EpisodeStatus;
  projectId?:string;
};
const exact = (v:unknown,keys:string[]):v is Record<string,unknown> => !!v && typeof v==='object' &&
  !Array.isArray(v) && Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const number = (v:unknown):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>0;
const text = (v:unknown,max:number):v is string => typeof v==='string' && v.trim().length>0 &&
  v.length<=max && !/[\u0000\uD800-\uDFFF]/u.test(v);
const key = (n:SeriesEpisodeNumber)=>n.season+'-'+n.episode;
const transferableTitle = (value:unknown):value is string =>
  text(value,SERIES_TITLE_LIMIT) && !/[\r\n\u2028\u2029]/u.test(value);
const titleIssue='Für den Folgenplan bitte einen einzeiligen Serientitel mit höchstens '+SERIES_TITLE_LIMIT+' Zeichen verwenden.';
const containsHeader = (beat:StoryBeat) => beat.text.split(/\r?\n/u).some(line=>
  isEpisodeHeader(line.trim()) || /^(?:serie|series)\s*:/iu.test(line.trim().normalize('NFKC')));

export function isSeriesPlan(value:unknown):value is SeriesPlan {
  if (!exact(value,['revision','arcs']) || typeof value.revision!=='number' ||
    !Number.isSafeInteger(value.revision) || value.revision<0 ||
    !Array.isArray(value.arcs) || value.arcs.length>24) return false;
  const titles = new Set<string>();
  const lengths = new Map<string,number>();
  for (const arc of value.arcs) {
    if (!exact(arc,['title','beats']) || !text(arc.title,120) || /[\r\n]/u.test(arc.title) ||
        !Array.isArray(arc.beats) || arc.beats.length!==ARC_PHASES.length) return false;
    const label=arc.title.normalize('NFKC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('de');
    if (titles.has(label)) return false;
    titles.add(label);
    let last:SeriesEpisodeNumber|undefined;
    for (const beat of arc.beats) {
      if (!exact(beat,['season','episode','text']) || !number(beat.season) || !number(beat.episode) ||
          !text(beat.text,6000)) return false;
      const item={season:beat.season,episode:beat.episode,text:beat.text};
      if (containsHeader(item) || (last && compareSeriesEpisodes(last,item)>=0)) return false;
      last=item;
      const length=(lengths.get(key(item))??0)+item.text.length+1;
      if (length>29000) return false;
      lengths.set(key(item),length);
    }
  }
  return new TextEncoder().encode(JSON.stringify(value)).length<=192*1024;
}

const FILE_LIMIT=200*1024;
const FILE_TYPE='zero-series-plan';
export type PortableSeriesPlan={title:string;arcs:StoryArc[]};

// Only authored text and episode numbers travel with a template. Never carry
// a database revision, owner, project, checkpoint, consent or status across.
export function seriesPlanFile(series:Pick<Series,'title'|'plan'>):Blob {
  const {title,plan}=series;
  if(!transferableTitle(title) || !isSeriesPlan(plan) || !plan.arcs.length || !plan.revision)
    throw Error('Bitte speichere zuerst einen gültigen Folgenplan mit einzeiligem Serientitel.');
  // Rebuild in a stable order even if PostgreSQL has reordered JSONB keys.
  const arcs=plan.arcs.map(arc=>({title:arc.title,beats:arc.beats.map(({season,episode,text})=>({season,episode,text}))}));
  const body=JSON.stringify({format:FILE_TYPE,version:1,title,arcs});
  const result=new Blob([body],{type:'application/json'});
  if(result.size>FILE_LIMIT)throw Error('Diese Vorlage ist zu groß.');
  return result;
}

export async function readSeriesPlanFile(file:Blob):Promise<PortableSeriesPlan>{
  if(!file || !Number.isSafeInteger(file.size) || file.size<1 || file.size>FILE_LIMIT)
    throw Error('Bitte wähle eine ZERO-Folgenplandatei bis 200 KiB.');
  let data:unknown;
  try {
    const bytes=await file.arrayBuffer();
    if(bytes.byteLength!==file.size)throw Error();
    data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch {throw Error('Die Folgenplandatei ist nicht lesbar.');}
  if(!exact(data,['format','version','title','arcs']) || data.format!==FILE_TYPE || data.version!==1 ||
     !transferableTitle(data.title))throw Error('Keine gültige ZERO-Folgenplandatei.');
  const check={revision:0,arcs:data.arcs};
  if(!isSeriesPlan(check) || !check.arcs.length)throw Error('Die Datei enthält keinen gültigen Handlungsbogen.');
  return {title:data.title,arcs:check.arcs};
}

// Match only numbered projects already linked by the owner. Occupied numbers
// say nothing about the content or artistic quality of a completed film.
export function seriesSchedule(series:Series,projects:readonly Film[]) {
  const plan=series.plan??{revision:0,arcs:[]};
  if (!isSeriesPlan(plan)) throw Error('Gespeicherter Folgenplan ist ungültig. Bitte zuerst die Serienfassung prüfen.');
  const slots=new Map<string,ScheduledEpisode>();
  plan.arcs.forEach((arc,index)=>arc.beats.forEach(({season,episode,text},phase)=>{
    const code=key({season,episode});
    const slot:ScheduledEpisode=slots.get(code)??{season,episode,status:'planned',beats:[]};
    slot.beats.push({arc:index,phase,text});
    slots.set(code,slot);
  }));
  const missing=new Set(series.projectIds);
  const links=new Set(missing);
  let latest:SeriesEpisodeNumber|undefined;
  const observe=(n:SeriesEpisodeNumber)=>{if(!latest||compareSeriesEpisodes(n,latest)>0)latest=n;};
  for (const slot of slots.values()) observe({season:slot.season,episode:slot.episode});
  for (const film of projects) {
    if (!links.has(film.id)) continue;
    if (!missing.delete(film.id)) throw Error('Die verknüpfte Projektkennung ist mehrdeutig.');
    const n=inspectSeriesEpisodeNumber(film.directorInput?.idea??'');
    if(n===null) throw Error('Eine verknüpfte Folge hat widersprüchliche Nummern.');
    if (!n) continue;
    observe(n);
    const slot=slots.get(key(n));
    if(!slot) continue;
    if(slot.status!=='planned') {
      slot.status='ambiguous';
      delete slot.projectId;
    } else {
      slot.status=film.status==='Schnittbereit'||film.status==='Exportiert'?'occupied':'started';
      slot.projectId=film.id;
    }
  }
  if(missing.size) throw Error('Es fehlen verknüpfte Projekte. Bitte die Serie neu laden.');
  const rows=[...slots.values()].sort(compareSeriesEpisodes);
  const first=rows.find(row=>row.status!=='occupied');
  return {rows,first,latest};
}

/** Build only the due episode from confirmed material, never from a future
 * resolution, arc label or free-form notes in the rest of the writing plan. */
export function plannedEpisodeIdea(series:Series, projects:readonly Film[]):string {
  const {first}=seriesSchedule(series,projects);
  if (!first || first.status!=='planned') throw Error('Keine freie nächste Folge im Plan.');
  if (!transferableTitle(series.title)) throw Error(titleIssue);
  const title=series.title.trim();
  return ['Serie: '+title,'Staffel '+first.season+', Folge '+first.episode,
    ...first.beats.map(beat=>beat.text.trim())].join('\n');
}

/** Explicit planning handoffs keep their optimistic revision even when the
 * author edits the words. An ordinary manual project is independent. */
export function currentPlanTarget(series:Series, projects:readonly Film[], idea:string, revision:unknown) {
  if (!series.plan || !number(revision) || revision!==series.plan.revision) return false;
  const target=readSeriesEpisodeNumber(idea);
  if (!target || readSeriesTitle(idea)!==series.title.trim()) return false;
  try {
    const {first}=seriesSchedule(series,projects);
    return first?.status==='planned' && compareSeriesEpisodes(first,target)===0;
  } catch { return false; }
}

/** All entries are checked before a write, including unchanged historical
 * entries. Never accept a silent deletion or a changed, already linked beat. */
export function reviewSeriesPlan(series:Series,projects:readonly Film[],incoming:unknown) {
  if (!transferableTitle(series.title)) return {status:400 as const,error:titleIssue};
  if (!isSeriesPlan(incoming) || !incoming.arcs.length) return {status:400 as const,error:'Jeder Bogen braucht einen eigenen Titel und drei aufsteigende Folgen mit Inhalt.'};
  const old=series.plan??{revision:0,arcs:[]};
  if (!isSeriesPlan(old) || old.revision!==incoming.revision || old.revision>=Number.MAX_SAFE_INTEGER)
    return {status:409 as const,error:'Der Folgenplan hat sich geändert. Bitte neu laden.'};
  if (incoming.arcs.length<old.arcs.length) return {status:409 as const,error:'Ein vorhandener Handlungsbogen fehlt.'};
  const plan={revision:old.revision+1,arcs:incoming.arcs};
  try {
    const before=seriesSchedule(series,projects);
    const after=seriesSchedule({...series,plan},projects);
    const fixed=(rows:ScheduledEpisode[])=>rows.filter(r=>r.status!=='planned')
      .map(r=>[r.season,r.episode,r.beats.map(b=>[b.arc,b.phase,b.text])]);
    if (JSON.stringify(fixed(before.rows))!==JSON.stringify(fixed(after.rows)))
      return {status:409 as const,error:'Diese Folge ist bereits belegt. Ihre Planung bleibt unverändert.'};
  } catch {
    return {status:409 as const,error:'Die verknüpften Projekte sind nicht eindeutig. Bitte zuerst die Serie prüfen.'};
  }
  return {status:200 as const,plan};
}
