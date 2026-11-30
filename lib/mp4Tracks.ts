export interface Mp4TrackPresence {
  hasVideoTrack: boolean; hasAudioTrack: boolean;
  hasVideoSamples: boolean; hasAudioSamples: boolean;
  videoSampleCount: number; audioSampleCount: number;
  videoSampleBytes: number; audioSampleBytes: number;
}
interface Box { type:string; offset:number; size:number; headerSize:number }
interface Track { id:number; kind:'vide'|'soun'; sampleCount:number; sampleBytes:number; hasSampleDescription:boolean }
const MAX_META=64*1024*1024, MAX_SAMPLES=5_000_000;
function boxHeader(d:Uint8Array,o:number,available:number):Box {
  if(o+8>d.length) throw Error('MP4 enthält einen unvollständigen Box-Header.');
  const v=new DataView(d.buffer,d.byteOffset,d.byteLength), n=v.getUint32(o);
  const type=String.fromCharCode(d[o+4],d[o+5],d[o+6],d[o+7]);
  let size=n,headerSize=8;
  if(n===1){if(o+16>d.length)throw Error('MP4 enthält einen unvollständigen Extended-Box-Header.');const z=v.getBigUint64(o+8);if(z>BigInt(Number.MAX_SAFE_INTEGER))throw Error('MP4-Box ist zu groß.');size=Number(z);headerSize=16;}
  else if(n===0)size=available;
  if(size<headerSize||size>available)throw Error(`MP4-Box ${type} besitzt eine ungültige Größe.`);
  return {type,offset:o,size,headerSize};
}
function boxes(d:Uint8Array,start:number,end:number):Box[]{const a:Box[]=[];let o=start;while(o<end){const b=boxHeader(d,o,end-o);a.push(b);o+=b.size;}return a;}
function kids(d:Uint8Array,b:Box){return boxes(d,b.offset+b.headerSize,b.offset+b.size);}
function p(b:Box){return b.offset+b.headerSize;}
function u32(d:Uint8Array,o:number,end:number){if(o<0||o+4>end)throw Error('MP4-Feld abgeschnitten.');return new DataView(d.buffer,d.byteOffset,d.byteLength).getUint32(o);}
function i32(d:Uint8Array,o:number,end:number){if(o<0||o+4>end)throw Error('MP4-Offset abgeschnitten.');return new DataView(d.buffer,d.byteOffset,d.byteLength).getInt32(o);}
function u64(d:Uint8Array,o:number,end:number){if(o<0||o+8>end)throw Error('MP4-Offset abgeschnitten.');const n=new DataView(d.buffer,d.byteOffset,d.byteLength).getBigUint64(o);if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('MP4-Offset zu groß.');return Number(n);}
function fullFlags(d:Uint8Array,b:Box){const q=p(b);return (d[q+1]<<16)|(d[q+2]<<8)|d[q+3];}
function handler(d:Uint8Array,b:Box){const q=p(b);if(b.size<b.headerSize+12)return '';return String.fromCharCode(d[q+8],d[q+9],d[q+10],d[q+11]);}
function trackId(d:Uint8Array,b:Box){const q=p(b),v=d[q];return u32(d,q+(v===1?20:12),b.offset+b.size);}
function sampleSizes(d:Uint8Array,stbl:Box):number[]{
 const list=kids(d,stbl),a=list.find(x=>x.type==='stsz'),z=list.find(x=>x.type==='stz2');
 if(a){const q=p(a),end=a.offset+a.size,constant=u32(d,q+4,end),count=u32(d,q+8,end);if(count>MAX_SAMPLES)throw Error('MP4 Sample-Limit überschritten.');if(constant)return Array(count).fill(constant);if(q+12+count*4>end)throw Error('MP4-stsz abgeschnitten.');return Array.from({length:count},(_,i)=>u32(d,q+12+i*4,end));}
 if(z){const q=p(z),end=z.offset+z.size,bits=d[q+7],count=u32(d,q+8,end);if(count>MAX_SAMPLES||![4,8,16].includes(bits))throw Error('MP4-stz2 ungültig.');const bytes=bits===4?Math.ceil(count/2):count*(bits/8);if(q+12+bytes>end)throw Error('MP4-stz2 abgeschnitten.');return Array.from({length:count},(_,i)=>{const at=q+12+(bits===4?Math.floor(i/2):i*(bits/8));return bits===4?(i%2===0?d[at]>>4:d[at]&15):bits===8?d[at]:new DataView(d.buffer,d.byteOffset,d.byteLength).getUint16(at);});}
 return [];
}
function sampleDescription(d:Uint8Array,stbl:Box){const b=kids(d,stbl).find(x=>x.type==='stsd');if(!b)return false;const q=p(b),count=u32(d,q+4,b.offset+b.size);return count>0&&boxes(d,q+8,b.offset+b.size).length===count;}
function classicSamples(d:Uint8Array,stbl:Box,mdats:Array<{start:number;end:number}>){
 if(!sampleDescription(d,stbl))return {count:0,bytes:0};
 const sizes=sampleSizes(d,stbl);if(!sizes.length)return {count:0,bytes:0};
 if(sizes.some(n=>n<=0))throw Error('MP4 enthält Samples ohne Nutzdaten-Größe.');
 const list=kids(d,stbl),co=list.find(x=>x.type==='stco'||x.type==='co64'),sc=list.find(x=>x.type==='stsc');
 if(!co||!sc)throw Error('MP4 Sample-Tabelle ohne Chunk-Zuordnung.');
 const q=p(co),wide=co.type==='co64',n=u32(d,q+4,co.offset+co.size),stride=wide?8:4;
 if(n>MAX_SAMPLES||q+8+n*stride>co.offset+co.size)throw Error('MP4 Chunk-Offsets ungültig.');
 const offsets=Array.from({length:n},(_,i)=>wide?u64(d,q+8+i*8,co.offset+co.size):u32(d,q+8+i*4,co.offset+co.size));
 const r=p(sc),count=u32(d,r+4,sc.offset+sc.size);
 if(!count||count>MAX_SAMPLES||r+8+count*12>sc.offset+sc.size)throw Error('MP4-stsc ungültig.');
 const map=Array.from({length:count},(_,i)=>({first:u32(d,r+8+i*12,sc.offset+sc.size),per:u32(d,r+12+i*12,sc.offset+sc.size)}));
 let ix=0,total=0;
 for(let chunk=1;chunk<=offsets.length;chunk++){let item=map[0];for(const m of map){if(m.first<=chunk)item=m;else break;}if(!item||item.first>chunk||!item.per)throw Error('MP4-stsc ungültig.');let bytes=0;for(let j=0;j<item.per&&ix<sizes.length;j++,ix++)bytes+=sizes[ix];if(!Number.isSafeInteger(bytes)||!Number.isSafeInteger(total+bytes))throw Error('MP4 Sample-Größe überschreitet sichere Ganzzahlgrenzen.');if(bytes&&!mdats.some(m=>offsets[chunk-1]>=m.start&&Number.isSafeInteger(offsets[chunk-1]+bytes)&&offsets[chunk-1]+bytes<=m.end))throw Error('MP4 Sample-Chunk verweist nicht auf mdat-Nutzdaten.');total+=bytes;}
 if(ix!==sizes.length)throw Error('MP4 Sample-Anzahl stimmt nicht mit stsc überein.');
 return {count:sizes.length,bytes:total};
}
function trexDefaults(d:Uint8Array,moov:Box){const m=kids(d,moov).find(x=>x.type==='mvex'),out=new Map<number,number>();if(m)for(const t of kids(d,m).filter(x=>x.type==='trex')){const q=p(t);out.set(u32(d,q+4,t.offset+t.size),u32(d,q+16,t.offset+t.size));}return out;}
function tfhdInfo(d:Uint8Array,b:Box){const q=p(b),end=b.offset+b.size,flags=fullFlags(d,b),id=u32(d,q+4,end);let c=q+8,base:number|null=null,def=0;if(flags&1){base=u64(d,c,end);c+=8;}if(flags&2)c+=4;if(flags&8)c+=4;if(flags&16)def=u32(d,c,end);return {id,base,def,defaultMoof:Boolean(flags&0x020000)};}
function fragmentRun(d:Uint8Array,b:Box,def:number,base:number|null,mdats:Array<{start:number;end:number}>){
 const q=p(b),end=b.offset+b.size,flags=fullFlags(d,b),count=u32(d,q+4,end);if(!count||count>MAX_SAMPLES)throw Error('MP4-Fragment ohne gültige Samples.');
 let c=q+8;if(!(flags&1))throw Error('MP4-Fragment ohne überprüfbaren Daten-Offset.');
 const dataOffset=i32(d,c,end);c+=4;if(flags&4)c+=4;
 if(base===null)throw Error('MP4-Fragment besitzt keinen eindeutig prüfbaren Basis-Offset.');
 const start=base+dataOffset;let bytes=0;
 for(let i=0;i<count;i++){if(flags&0x100)c+=4;const size=flags&0x200?u32(d,c,end):def;if(flags&0x200)c+=4;if(flags&0x400)c+=4;if(flags&0x800)c+=4;if(size<=0)throw Error('MP4-Fragment-Sample ohne nachweisbare Größe.');bytes+=size;}
 if(c>end||!Number.isSafeInteger(bytes)||!Number.isSafeInteger(start+bytes)||!mdats.some(m=>start>=m.start&&start+bytes<=m.end))throw Error('MP4-Fragment-Samples verweisen nicht auf mdat-Nutzdaten.');
 return {count,bytes};
}
export async function inspectMp4Tracks(blob:Blob):Promise<Mp4TrackPresence>{
 let offset=0,ftyp=false,moovBytes:Uint8Array|null=null,moovHeader=8;const moofs:Box[]=[],mdats:Array<{start:number;end:number}>=[];
 while(offset<blob.size){const remain=blob.size-offset,h=new Uint8Array(await blob.slice(offset,Math.min(blob.size,offset+16)).arrayBuffer()),b=boxHeader(h,0,remain);if(b.type==='ftyp')ftyp=true;if(b.type==='moov'){if(b.size>MAX_META)throw Error('MP4-Metadaten zu groß.');moovHeader=b.headerSize;moovBytes=new Uint8Array(await blob.slice(offset,offset+b.size).arrayBuffer());}if(b.type==='moof'){if(b.size>MAX_META)throw Error('MP4-Fragment-Metadaten zu groß.');moofs.push(b);}if(b.type==='mdat')mdats.push({start:offset+b.headerSize,end:offset+b.size});offset+=b.size;}
 if(!ftyp||!moovBytes||!mdats.length)throw Error('MP4 unvollständig: ftyp, moov oder mdat fehlen.');
 const moov=boxHeader(moovBytes,0,moovBytes.length);if(moov.headerSize!==moovHeader)throw Error('MP4-moov Header inkonsistent.');
 const tracks:Track[]=[];
 for(const trak of kids(moovBytes,moov).filter(x=>x.type==='trak')){const a=kids(moovBytes,trak),tkhd=a.find(x=>x.type==='tkhd'),mdia=a.find(x=>x.type==='mdia');if(!tkhd||!mdia)continue;const m=kids(moovBytes,mdia),h=m.find(x=>x.type==='hdlr'),kind=h?handler(moovBytes,h):'';if(kind!=='vide'&&kind!=='soun')continue;const minf=m.find(x=>x.type==='minf'),stbl=minf?kids(moovBytes,minf).find(x=>x.type==='stbl'):undefined;const sample=stbl?classicSamples(moovBytes,stbl,mdats):{count:0,bytes:0};tracks.push({id:trackId(moovBytes,tkhd),kind,sampleCount:sample.count,sampleBytes:sample.bytes,hasSampleDescription:Boolean(stbl&&sampleDescription(moovBytes,stbl))});}
 const defaults=trexDefaults(moovBytes,moov);
 for(const moof of moofs){const data=new Uint8Array(await blob.slice(moof.offset,moof.offset+moof.size).arrayBuffer()),local=boxHeader(data,0,data.length);for(const traf of kids(data,local).filter(x=>x.type==='traf')){const parts=kids(data,traf),tf=parts.find(x=>x.type==='tfhd');if(!tf)continue;const info=tfhdInfo(data,tf),track=tracks.find(t=>t.id===info.id);if(!track)continue;if(!track.hasSampleDescription)throw Error('MP4-Fragment-Track besitzt keine Sample-Beschreibung.');const base=info.base??(info.defaultMoof?moof.offset:null);for(const trun of parts.filter(x=>x.type==='trun')){const run=fragmentRun(data,trun,info.def||defaults.get(info.id)||0,base,mdats);track.sampleCount+=run.count;track.sampleBytes+=run.bytes;}}}
 const audio=tracks.filter(t=>t.kind==='soun'),video=tracks.filter(t=>t.kind==='vide');
 const audioSampleCount=audio.reduce((s,t)=>s+t.sampleCount,0),videoSampleCount=video.reduce((s,t)=>s+t.sampleCount,0);
 const audioSampleBytes=audio.reduce((s,t)=>s+t.sampleBytes,0),videoSampleBytes=video.reduce((s,t)=>s+t.sampleBytes,0);
 return {hasVideoTrack:video.length>0,hasAudioTrack:audio.length>0,hasVideoSamples:videoSampleCount>0&&videoSampleBytes>0,hasAudioSamples:audioSampleCount>0&&audioSampleBytes>0,videoSampleCount,audioSampleCount,videoSampleBytes,audioSampleBytes};
}
