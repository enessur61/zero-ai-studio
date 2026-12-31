import {bookLimit,bookUnavailable,checkEntry,readEdition,type Edition,type FilmBooks} from '../memory/filmBooks.ts';
import {openPackage,type CelPackage} from './celPackage.ts';
import {directScript,scriptFromText,type Script} from './paperDialogue.ts';
import {loadDialogue,saveDialogue} from './paperDialogueProject.ts';
import {loadSeries,saveSeries,type Collection} from './paperSeries.ts';

type Progress=(v:number,label:string)=>void;
export type Opening={title:string;series:string;raw:string;setting:NonNullable<Script['setting']>;light:Script['light']};

export function newProduction(input:Opening):Script{
  const title=input.title.trim(),series=input.series.trim();
  if(!title)throw Error('Gib deinem Projekt einen Titel.');
  const book=scriptFromText(input.raw);
  // Never bring the sample cast, its audio or any previous project's takes
  // into an unused role of a new single-speaker script.
  const used=new Set(book.lines.map(l=>l.actor));
  for(const index of [0,1] as const)if(!used.has(index)){
    const name=book.cast[1-index].name.toLocaleLowerCase('de');
    book.cast[index].name=name==='zweite rolle'?'Weitere Rolle':'Zweite Rolle';
  }
  book.credits={title,series,episode:1,...(series?{season:1}:{})};
  book.light=input.light;
  book.setting=input.setting;
  directScript(book);
  return book;
}

function describe(data:Collection,meta:Pick<Edition,'id'|'size'|'stamp'|'time'|'kind'>){
  const {book,others}=data,books=[book,...others];
  const title=book.credits?.title??Array.from(book.lines[0].text).slice(0,44).join('').trim();
  return readEdition({...meta,title,series:book.credits?.series??'',episodes:books.length,
    setting:book.setting??'quay',light:book.light,lines:books.reduce((n,b)=>n+b.lines.length,0),
    voices:books.reduce((n,b)=>n+b.lines.filter(l=>l.track).length,0)});
}

export async function readProjectFile(file:File,signal:AbortSignal,progress?:Progress,expected?:Edition){
  signal.throwIfAborted();
  if(file.size>bookLimit)throw Error('Die Projektdatei ist größer als 500 MiB.');
  const info=await openPackage([file],300000,bookLimit,signal,true);
  const version=info?.manifest?.version;
  if(!info||version!=='ZERO-Serie-1'&&version!=='ZERO-Dialog-1')throw Error('Wähle ein Dialogbuch oder eine Serienmappe von ZERO.');
  const kind=version==='ZERO-Serie-1'?'series':'dialog';
  if(expected&&(info.id!==expected.id||file.size!==expected.size||expected.kind!==kind))throw Error(bookUnavailable);
  const data:Collection=kind==='series'?await loadSeries(file,signal,progress):
    {book:await loadDialogue(file,signal,info.id),others:[]};
  signal.throwIfAborted();
  if(expected)checkEntry(describe(data,expected),expected);
  return data;
}

export async function verifiedEdition(store:FilmBooks,key:Edition,signal:AbortSignal,progress?:Progress){
  signal.throwIfAborted();
  const entry=readEdition(key);
  const bytes=await store.read(entry);
  signal.throwIfAborted();
  const name='ZERO-'+(entry.kind==='series'?'Serie':'Dialog')+'-'+entry.id.slice(0,10)+'.zero';
  const data=await readProjectFile(new File([bytes],name),signal,progress,entry);
  return {data,blob:bytes,name};
}

export async function openEdition(store:FilmBooks,key:Edition,signal:AbortSignal,progress?:Progress){
  return (await verifiedEdition(store,key,signal,progress)).data;
}

export async function rememberEdition(store:FilmBooks,data:Collection,signal:AbortSignal,progress:Progress=()=>{}){
  signal.throwIfAborted();
  const series=data.others.length>0;
  const file:CelPackage=series?await saveSeries(data,signal,(v,label)=>progress(Math.round(v*.44),label)):
    await saveDialogue(data.book,signal);
  if(file.blob.size>bookLimit)throw Error('Die Mappe ist für eine lokale Fassung zu groß. Sichere die Dialogbücher einzeln.');
  const entry=describe(data,{id:file.id,size:file.blob.size,stamp:crypto.randomUUID(),time:Date.now(),kind:series?'series':'dialog'});
  signal.throwIfAborted();
  progress(45,'Fassung auf diesem Gerät sichern');
  signal.throwIfAborted();
  const result=await store.add(entry,file.blob,signal);
  signal.throwIfAborted();
  // Read through the normal importer. Saving an identical book cannot
  // silently bless a broken or incomplete earlier copy.
  progress(52,'Gespeicherte Fassung prüfen');
  await openEdition(store,result.entry,signal,(v,label)=>progress(52+Math.round(.47*v),label));
  return result;
}
