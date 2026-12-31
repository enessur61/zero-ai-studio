import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {openMediaDb} from '../../../lib/sceneVideoStore.ts';

// Different key prefix from scene clips, preview exports and render checkpoints.
// Only the static editor opts in, scoped to its exact directory on this origin.
const family='zero-film-editions-v1';
const table='scene-videos';
export const bookLimit=500*1024*1024;
export const bookUnavailable='Diese Fassung fehlt oder ist beschädigt. Die anderen Fassungen bleiben erhalten.';
const changed='Diese Fassung hat sich in einem anderen Fenster geändert. Öffne „Meine Projekte“ erneut.';
export type Edition={id:string;stamp:string;time:number;title:string;series:string;
  episodes:number;lines:number;voices:number;size:number;kind:'dialog'|'series';
  light:'night'|'dawn'|'sunset';setting:'quay'|'train'};
export type Catalog={items:Edition[];invalid:number};
const integer=(n:number,lo:number,hi:number)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
const text=(value:string,n:number)=>typeof value==='string'&&value.length<=n&&!/[\u0000-\u001f\u007f]/u.test(value);

export function readEdition(value:unknown):Edition{
  const e=value as Edition;
  if(!e||typeof e.id!=='string'||!/^[a-f0-9]{64}$/.test(e.id)||typeof e.stamp!=='string'||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(e.stamp)||
    !integer(e.time,1,8640000000000000)||!text(e.title,96)||!e.title.trim()||!text(e.series,72)||
    !integer(e.size,75,bookLimit)||!integer(e.episodes,1,65536)||!integer(e.lines,e.episodes,MAX_VIDEO_SCENES*e.episodes)||
    !integer(e.voices,0,e.lines)||!['dialog','series'].includes(e.kind)||
    !['night','dawn','sunset'].includes(e.light)||!['quay','train'].includes(e.setting)||
    e.kind==='dialog'&&e.episodes!==1||e.kind==='series'&&!e.series)throw Error(bookUnavailable);
  return {id:e.id,stamp:e.stamp,time:e.time,title:e.title,series:e.series,episodes:e.episodes,
    lines:e.lines,voices:e.voices,size:e.size,kind:e.kind,light:e.light,setting:e.setting};
}

export function asCatalog(records:unknown[]):Catalog{
  const items:Edition[]=[];
  for(const item of records)try{items.push(readEdition(item));}catch{/* Isolate a damaged entry. */}
  items.sort((a,b)=>b.time-a.time||a.id.localeCompare(b.id));
  return {items,invalid:records.length-items.length};
}

type Action={type:'list'}|{type:'add';entry:Edition;blob:Blob;signal?:AbortSignal}|{type:'read'|'remove';entry:Edition};
type Result={list?:Catalog;entry?:Edition;body?:Blob;created?:boolean};
export function checkEntry(actual:unknown,expected:Edition){
  if(actual===undefined)throw Error(changed);
  const old=readEdition(actual);
  if(JSON.stringify(old)!==JSON.stringify(readEdition(expected)))throw Error(changed);
  return old;
}

// Payloads are separate from the list. Native Blob storage avoids allocating
// a second contiguous buffer for an entire season on a phone. An insertion
// either saves both records or aborts. An existing edition is never replaced.
async function transact(path:string,action:Action):Promise<Result>{
  const signal=action.type==='add'?action.signal:undefined;
  signal?.throwIfAborted();
  const db=await openMediaDb();
  try{
    signal?.throwIfAborted();
    return await new Promise<Result>((resolve,reject)=>{
      const tx=db.transaction(table,action.type==='read'||action.type==='list'?'readonly':'readwrite');
      const store=tx.objectStore(table);
      let result:Result={},reason:unknown;
      const fail=(e:unknown)=>{reason=e;tx.abort();};
      const cancel=()=>{
        // A commit that has already started cannot be rolled back.
        try{tx.abort();reason=signal?.reason;}catch{/* The transaction is finishing. */}
      };
      const detach=()=>signal?.removeEventListener('abort',cancel);
      tx.oncomplete=()=>{detach();resolve(result);};
      tx.onabort=()=>{detach();reject(reason??tx.error??Error(bookUnavailable));};
      signal?.addEventListener('abort',cancel,{once:true});
      if(action.type==='list'){
        const all=store.getAll(IDBKeyRange.bound([family,path,0],[family,path,1],false,true));
        all.onsuccess=()=>{try{result={list:asCatalog(all.result)};}catch(e){fail(e);}};
        return;
      }
      const e=readEdition(action.entry);
      const key=[family,path,0,e.id],bodyKey=[family,path,1,e.id];
      const head=store.get(key);
      head.onsuccess=()=>{
        try{
          if(action.type==='add'){
            if(!(action.blob instanceof Blob)||action.blob.size!==e.size)throw Error(bookUnavailable);
            if(head.result!==undefined){
              const stored=readEdition(head.result);
              checkEntry(stored,{...e,stamp:stored.stamp,time:stored.time});
              result={entry:stored,created:false};return;
            }
            store.add(action.blob,bodyKey);
            store.add(e,key);
            result={entry:e,created:true};
            return;
          }
          checkEntry(head.result,e);
          if(action.type==='remove'){store.delete(key);store.delete(bodyKey);return;}
          const media=store.get(bodyKey);
          media.onsuccess=()=>{
            const data=media.result;
            if(!(data instanceof Blob)||data.size!==e.size)return fail(Error(bookUnavailable));
            result={body:data,entry:e};
          };
        }catch(error){fail(error);}
      };
    });
  }finally{db.close();}
}

export function filmBooks(){
  const path=new URL('.',window.location.href).pathname;
  return {
    async list(){return (await transact(path,{type:'list'})).list!;},
    async add(entry:Edition,blob:Blob,signal?:AbortSignal){
      const res=await transact(path,{type:'add',entry,blob,signal});
      return {entry:res.entry!,created:res.created!};
    },
    async read(entry:Edition){return (await transact(path,{type:'read',entry})).body!;},
    async remove(entry:Edition){await transact(path,{type:'remove',entry});},
  };
}
export type FilmBooks=ReturnType<typeof filmBooks>;
