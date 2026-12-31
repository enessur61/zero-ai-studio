import {bookLimit,bookUnavailable,checkEntry,readEdition,type Edition,type FilmBooks} from '../memory/filmBooks.ts';
import {openPackage,type CelPackage} from './celPackage.ts';
import {directScript,scriptFromText,type Script} from './paperDialogue.ts';
import {isDialogueVersion,loadDialogue,saveDialogue} from './paperDialogueProject.ts';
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

async function inspectProject(file:File,signal:AbortSignal,progress?:Progress,expected?:Edition){
  signal.throwIfAborted();
  if(file.size>bookLimit)throw Error('Die Projektdatei ist größer als 500 MiB.');
  const info=await openPackage([file],300000,bookLimit,signal,true);
  const version=info?.manifest?.version;
  if(!info||version!=='ZERO-Serie-1'&&!isDialogueVersion(version))throw Error('Wähle ein Dialogbuch oder eine Serienmappe von ZERO.');
  const kind:Edition['kind']=version==='ZERO-Serie-1'?'series':'dialog';
  if(expected&&(info.id!==expected.id||file.size!==expected.size||expected.kind!==kind))throw Error(bookUnavailable);
  const data:Collection=kind==='series'?await loadSeries(file,signal,progress):
    {book:await loadDialogue(file,signal,info.id),others:[]};
  signal.throwIfAborted();
  if(expected)checkEntry(describe(data,expected),expected);
  return {data,id:info.id,kind};
}

export async function readProjectFile(file:File,signal:AbortSignal,progress?:Progress,expected?:Edition){
  return (await inspectProject(file,signal,progress,expected)).data;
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
  return storeChecked(store,entry,file.blob,signal,progress);
}

async function storeChecked(store:FilmBooks,entry:Edition,blob:Blob,signal:AbortSignal,progress:Progress){
  signal.throwIfAborted();
  progress(45,'Fassung auf diesem Gerät sichern');
  signal.throwIfAborted();
  const result=await store.add(entry,blob,signal);
  signal.throwIfAborted();
  // Read through the normal importer. Saving an identical book cannot
  // silently bless a broken or incomplete earlier copy.
  progress(52,'Gespeicherte Fassung prüfen');
  await openEdition(store,result.entry,signal,(v,label)=>progress(52+Math.round(.47*v),label));
  return result;
}

type StorageIssue='quota'|'unavailable';
export type TransferReport={added:number;existing:number;failed:string[];remaining:number;stopped?:StorageIssue};

// Some WebKit profiles allow opening and reading the database but fail
// when persisting a Blob. This is not evidence that the file is damaged.
export function projectStorageIssue(error:unknown):StorageIssue|undefined{
  if(!error||typeof error!=='object'||!('name' in error))return;
  switch(error.name){
    case 'QuotaExceededError':return 'quota';
    case 'UnknownError':case 'SecurityError':case 'NotAllowedError':case 'InvalidStateError':
    case 'DataCloneError':case 'ReadOnlyError':case 'NotSupportedError':case 'AbortError':
      return 'unavailable';
  }
}

// A change of origin creates a new local library. Accept only the files
// the owner picked. The original, fully verified package stays byte-exact,
// including a series with a single book and the selected episode.
async function importEntry(file:File,signal:AbortSignal,progress:Progress){
  const {data,id,kind}=await inspectProject(file,signal,(value,label)=>progress(Math.round(value*.44),label));
  return describe(data,{kind,id,stamp:crypto.randomUUID(),time:Date.now(),size:file.size});
}

export async function importEditions(store:FilmBooks,files:readonly File[],signal:AbortSignal,progress:Progress=()=>{}){
  const report:TransferReport={added:0,existing:0,failed:[],remaining:files.length};
  signal.throwIfAborted();
  // Decode and verify one project at a time. A corrupt file must not
  // invalidate good neighbours or replace the active book.
  for(const [i,file] of files.entries()){
    signal.throwIfAborted();
    const step:Progress=(value,label)=>progress(Math.floor((i*100+value)/files.length),(i+1)+' von '+files.length+' · '+label);
    step(0,'Kopie prüfen');
    let entry:Edition;
    try{
      entry=await importEntry(file,signal,step);
    }catch{
      signal.throwIfAborted();
      report.failed.push(file.name);
      report.remaining--;
      continue;
    }
    try{
      const {created}=await storeChecked(store,entry,file.slice(0,file.size,'application/octet-stream'),signal,step);
      if(created)report.added++;else report.existing++;
    }catch(error){
      signal.throwIfAborted();
      const issue=projectStorageIssue(error);
      if(issue){report.stopped=issue;break;}
      report.failed.push(file.name);
    }
    report.remaining--;
  }
  signal.throwIfAborted();
  return report;
}
