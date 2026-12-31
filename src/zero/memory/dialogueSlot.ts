import {openMediaDb} from '../../../lib/sceneVideoStore.ts';
import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';

// A single optional slot in the static film editor. Array keys do not
// overlap with project IDs or the Director slot. Use the actual path,
// never a query, URL fragment, user-supplied project name or actor name.
export const slotChanged='Der Drehstand hat sich geändert. Öffne den aktuellen Stand erneut.';
export const slotInvalid='Der lokale Drehstand ist unvollständig. Deine Datei in „Dateien“ bleibt erhalten.';
const scope='zero-film-dialogue-v1';
const storeName='scene-videos';
export type PictureProof={index:number;size:number;digest:string;picture:string};
export type Snapshot={
  owner:string;script:string;size:number;count:number;renderer:number;pictures:PictureProof[];
};
const hex=(s:string)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const int=(n:number,min:number,max:number)=>Number.isSafeInteger(n)&&n>=min&&n<=max;

export function snapshot(data:unknown):Snapshot{
  const v=data as Snapshot;
  if(!v||typeof v.owner!=='string'||!/^[a-f0-9-]{36}$/.test(v.owner)||!hex(v.script)||
    !int(v.size,1,MAX_VIDEO_EXPORT_BYTES+300100)||!int(v.count,1,MAX_VIDEO_SCENES)||
    !int(v.renderer,1,1e6)||!Array.isArray(v.pictures)||v.pictures.length>v.count)throw Error(slotInvalid);
  let total=0;
  const seen=new Set<number>();
  const pictures=Array.from(v.pictures,p=>{
    if(!p||!int(p.index,0,v.count-1)||seen.has(p.index)||!int(p.size,1,MAX_VIDEO_EXPORT_BYTES)||
      !hex(p.digest)||!hex(p.picture)||(total+=p.size)>MAX_VIDEO_EXPORT_BYTES)throw Error(slotInvalid);
    seen.add(p.index);
    return {index:p.index,size:p.size,digest:p.digest,picture:p.picture};
  });
  return {owner:v.owner,script:v.script,size:v.size,count:v.count,renderer:v.renderer,pictures};
}

type Operation={op:'head'}|{op:'part';current:Snapshot;index:number}|
  {op:'start';next:Snapshot;body:ArrayBuffer}|{op:'append';current:Snapshot;part:PictureProof;body:ArrayBuffer}|
  {op:'remove';current:Snapshot};

export function changeSlot(old:unknown,update:Operation){
  const before=old===undefined?undefined:snapshot(old);
  if('current' in update&&(!before||JSON.stringify(before)!==JSON.stringify(snapshot(update.current))))throw Error(slotChanged);
  if(update.op==='head')return {meta:before};
  if(update.op==='remove')return {remove:true};
  if(update.op==='part'){
    const size=update.index===-1?before!.size:before!.pictures.find(p=>p.index===update.index)?.size;
    if(!size)throw Error(slotInvalid);
    return {read:update.index,size};
  }
  if(update.op==='start'&&before)throw Error(slotChanged);
  const append=update.op==='append';
  const meta=snapshot(append?{...before,pictures:[...before!.pictures,update.part]}:update.next);
  if(!append&&meta.pictures.length)throw Error(slotInvalid);
  const expected=append?update.part.size:meta.size;
  if(!(update.body instanceof ArrayBuffer)||update.body.byteLength!==expected)throw Error(slotInvalid);
  return {meta,write:append?update.part.index:-1,body:update.body};
}

// Check the revision and append bytes plus their proof inside one transaction.
// A crashed tab, quota error or racing window cannot advance the manifest
// without writing the entire verified shot. No partial data is published.
async function transact(path:string,update:Operation){
  const db=await openMediaDb();
  try{
    return await new Promise<{meta?:Snapshot;bytes?:ArrayBuffer}>((resolve,reject)=>{
      const ro=update.op==='head'||update.op==='part';
      const tx=db.transaction(storeName,ro?'readonly':'readwrite');
      const store=tx.objectStore(storeName);
      const key=(n:number)=>[scope,path,n];
      const head=store.get(key(-2));
      let meta:Snapshot|undefined,bytes:ArrayBuffer|undefined,problem:unknown;
      function fail(e:unknown){problem=e;tx.abort();}
      head.onsuccess=()=>{
        try{
          const step=changeSlot(head.result,update);
          meta=step.meta;
          if(step.remove)store.delete(IDBKeyRange.bound(key(-2),key(MAX_VIDEO_SCENES-1)));
          else if(step.write!==undefined){
            store.add(step.body,key(step.write));
            store.put(meta,key(-2));
          }else if(step.read!==undefined){
            const get=store.get(key(step.read));
            get.onsuccess=()=>{
              if(!(get.result instanceof ArrayBuffer)||get.result.byteLength!==step.size)return fail(Error(slotInvalid));
              bytes=get.result;
            };
          }
        }catch(e){fail(e);}
      };
      tx.oncomplete=()=>resolve({meta,bytes});
      tx.onabort=()=>reject(problem??tx.error??Error(slotInvalid));
    });
  }finally{db.close();}
}

export function dialogueSlot(){
  const path=new URL('.',window.location.href).pathname;
  return {
    async head(){return (await transact(path,{op:'head'})).meta;},
    async read(current:Snapshot,index:number){return (await transact(path,{op:'part',current,index})).bytes!;},
    async start(next:Snapshot,body:ArrayBuffer){return (await transact(path,{op:'start',next,body})).meta!;},
    async append(current:Snapshot,part:PictureProof,body:ArrayBuffer){return (await transact(path,{op:'append',current,part,body})).meta!;},
    async remove(current:Snapshot){await transact(path,{op:'remove',current});},
  };
}
export type DialogueSlot=ReturnType<typeof dialogueSlot>;
