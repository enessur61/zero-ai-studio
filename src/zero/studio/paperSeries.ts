import {compareSeriesEpisodes,type SeriesEpisodeNumber} from '../memory/seriesEpisode.ts';
import {directScript,readCredits,rehearsalVoice,scriptFromText,type Script} from './paperDialogue.ts';
import {loadDialogue,saveDialogue} from './paperDialogueProject.ts';
import {makePackage,openPackage} from './celPackage.ts';

export type Collection={book:Script;others:Script[]};
type Seat=SeriesEpisodeNumber&{series:string;title:string;book:Script};
type Entry={id:string;size:number};
type Progress=(v:number,label:string)=>void;
const format='ZERO-Serie-1';
const header=64*1024;
const maximum=500*1024*1024;
const invalid='Die Serienmappe ist unvollständig oder beschädigt.';
const full='Die Serienmappe überschreitet den Archivplatz. Sichere die Folgen einzeln als Dialogbücher.';
const label=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,' ').toLocaleLowerCase('de');
export const marker=(n:SeriesEpisodeNumber)=>'S'+String(n.season).padStart(2,'0')+' E'+String(n.episode).padStart(2,'0');

function seat(book:Script):Seat{
  if(!book.credits?.series)throw Error('Gib der Folge zuerst einen Titel und eine Serie.');
  const c=readCredits(book.credits);
  return {...c,season:c.season??1,book};
}

export function orderedEpisodes({book,others}:Collection){
  const first=seat(book);
  const items=[first,...others.map(seat)].sort(compareSeriesEpisodes);
  for(const [i,row] of items.entries()){
    if(label(row.series)!==label(first.series))throw Error('Die Folgen einer Mappe brauchen denselben Serientitel.');
    if(i>0&&compareSeriesEpisodes(items[i-1],row)===0)throw Error(marker(row)+' ist bereits in dieser Serie.');
  }
  return items;
}

export function openEpisode(collection:Collection,requested:Script):Collection{
  const ordered=orderedEpisodes(collection);
  if(!ordered.some(s=>s.book===requested))throw Error(invalid);
  return {book:requested,others:ordered.map(s=>s.book).filter(b=>b!==requested)};
}

export function nextEpisode(last:SeriesEpisodeNumber,newSeason:boolean){
  return newSeason?{season:last.season+1,episode:1}:{season:last.season,episode:last.episode+1};
}
const sameCast=(a:Script,b:Script)=>a.cast.every((c,i)=>label(c.name)===label(b.cast[i].name));

/** Keep the actor slots even if the second role speaks first. Begin from
 * an empty line list so that repeated words cannot copy another episode's
 * take or a manual mouth correction. Running time is fitted to the new text. */
export function continueSeries(collection:Collection,title:string,text:string,newSeason:boolean):Collection{
  const rows=orderedEpisodes(collection);
  const last=rows.at(-1)!;
  const source=collection.book;
  const credits=readCredits({title:title.trim(),series:rows[0].series,...nextEpisode(last,newSeason)});
  const next=scriptFromText(text,{...source,credits,lines:[],target:undefined});
  if(!sameCast(source,next))throw Error('Verwende für die Fortsetzung die Namen '+source.cast.map(a=>a.name).join(' und ')+'.');
  const book={...next,cast:source.cast.map(a=>({...a})) as Script['cast']};
  directScript(book);
  return {book,others:rows.map(s=>s.book)};
}

export function castChanges(previous:Script,current:Script){
  if(!sameCast(previous,current))return {matched:false,changes:['Andere Rollen oder andere Reihenfolge']};
  const changes:string[]=[];
  for(const [i,role] of current.cast.entries()){
    const old=previous.cast[i],diff:string[]=[];
    if(old.look!==role.look)diff.push('Figur');
    if(old.coat!==role.coat)diff.push('Kleidung');
    if(old.hair!==role.hair)diff.push('Haarfarbe');
    if(rehearsalVoice(old,i)!==rehearsalVoice(role,i))diff.push('Probestimme');
    if(diff.length)changes.push(role.name+' · '+diff.join(', '));
  }
  return {matched:true,changes};
}
export function matchCast(previous:Script,current:Script){
  if(!sameCast(previous,current))throw Error('Die Rollen passen nicht zusammen.');
  const next={...current,cast:previous.cast.map((a,i)=>({...a,name:current.cast[i].name})) as Script['cast']};
  directScript(next);
  return next;
}

function manifest(entries:Entry[],active:number){return {version:format,active,entries};}
// Each nested book is independently recoverable and uses its original
// digest. The outer manifest binds the order, current book and boundaries.
export async function saveSeries(collection:Collection,signal:AbortSignal,progress:Progress=()=>{}){
  signal.throwIfAborted();
  const rows=orderedEpisodes(collection);
  const entries:Entry[]=[],media:Blob[]=[];
  let bytes=0;
  for(const [i,row] of rows.entries()){
    signal.throwIfAborted();
    progress(Math.round(97*i/rows.length),marker(row)+' · Dialogbuch sichern');
    const {id,blob}=await saveDialogue(row.book,signal);
    bytes+=blob.size;
    if(bytes>maximum)throw Error(full);
    entries.push({id,size:blob.size});media.push(blob);
  }
  const doc=manifest(entries,rows.findIndex(s=>s.book===collection.book));
  if(new Blob([JSON.stringify(doc)]).size>header)throw Error(full);
  const saved=await makePackage('Serie',doc,media,header,signal);
  signal.throwIfAborted();
  if(saved.blob.size>maximum)throw Error(full);
  return saved;
}
export async function loadSeries(file:File,signal:AbortSignal,progress:Progress=()=>{}):Promise<Collection>{
  signal.throwIfAborted();
  if(file.size>maximum)throw Error(full);
  const data=await openPackage([file],header,maximum,signal);
  if(!data||data.manifest?.version!==format)throw Error('Wähle eine ZERO-Serienmappe. Für eine einzelne Folge nutze „Dialogbuch öffnen“.');
  const {active,entries}=data.manifest;
  if(!Array.isArray(entries)||!Number.isInteger(active)||active<0||active>=entries.length)throw Error(invalid);
  const ids=new Set<string>();
  let total=0;
  const checked=entries.map((e:Entry)=>{
    if(typeof e?.id!=='string'||!/^[a-f0-9]{64}$/.test(e.id)||ids.has(e.id)||!Number.isSafeInteger(e.size)||e.size<=0)throw Error(invalid);
    ids.add(e.id);total+=e.size;
    if(total>data.media.size)throw Error(invalid);
    return {id:e.id,size:e.size};
  });
  if(total!==data.media.size||JSON.stringify(manifest(checked,active))!==data.raw)throw Error(invalid);
  const books:Script[]=[];
  let at=0;
  for(const [i,entry] of checked.entries()){
    signal.throwIfAborted();
    progress(Math.round(i*97/checked.length),'Folge '+(i+1)+' von '+entries.length+' prüfen');
    const part=data.media.slice(at,at+entry.size);
    books.push(await loadDialogue(new File([part],'Dialog.zero'),signal,entry.id));
    at+=entry.size;
  }
  signal.throwIfAborted();
  const result={book:books[active],others:books.filter((_,i)=>i!==active)};
  if(orderedEpisodes(result).some((item,i)=>item.book!==books[i]))throw Error(invalid);
  return result;
}
