import assert from 'node:assert/strict';
import { inspectMp4Tracks } from '../lib/mp4Tracks.ts';
const concat=(...parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;};
const u32=(n:number)=>{const a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);return a;};
const box=(type:string,payload:Uint8Array)=>{const a=new Uint8Array(8+payload.length);new DataView(a.buffer).setUint32(0,a.length);a.set([...type].map(c=>c.charCodeAt(0)),4);a.set(payload,8);return a;};
const full=(type:string,payload:Uint8Array,flags=0)=>box(type,concat(new Uint8Array([0,(flags>>16)&255,(flags>>8)&255,flags&255]),payload));
const tkhd=(id:number)=>box('tkhd',concat(new Uint8Array(12),u32(id)));
const hdlr=(kind:'vide'|'soun')=>full('hdlr',concat(new Uint8Array(4),new TextEncoder().encode(kind),new Uint8Array(4)));
const stsd=(kind:'vide'|'soun')=>full('stsd',concat(u32(1),box(kind==='soun'?'mp4a':'avc1',new Uint8Array())));
const stsz=(sizes:number[])=>full('stsz',concat(u32(0),u32(sizes.length),...sizes.map(u32)));
const stz2=(sizes:number[])=>{const packed=new Uint8Array(Math.ceil(sizes.length/2));sizes.forEach((s,i)=>packed[Math.floor(i/2)]|=(i%2===0?s<<4:s));return full('stz2',concat(new Uint8Array([0,0,0,4]),u32(sizes.length),packed));};
const stco=(offset:number)=>full('stco',concat(u32(1),u32(offset)));
const stsc=()=>full('stsc',concat(u32(1),u32(1),u32(1),u32(1)));
function classicTrack(kind:'vide'|'soun',id:number,offset:number,sizes:number[],compact=false){
 const table=concat(stsd(kind),compact?stz2(sizes):stsz(sizes),stco(offset),stsc());
 return box('trak',concat(tkhd(id),box('mdia',concat(hdlr(kind),box('minf',box('stbl',table))))));
}
function classicFixture(audioSizes=[4],compact=false){
 const ftyp=box('ftyp',new Uint8Array(16));
 const placeholder=box('moov',concat(classicTrack('vide',1,0,[4]),classicTrack('soun',2,0,audioSizes,compact)));
 const dataStart=ftyp.length+placeholder.length+8;
 const moov=box('moov',concat(classicTrack('vide',1,dataStart,[4]),classicTrack('soun',2,dataStart+4,audioSizes,compact)));
 return new Blob([ftyp,moov,box('mdat',new Uint8Array(8))]);
}
function fragmentTrack(kind:'vide'|'soun',id:number){
 return box('trak',concat(tkhd(id),box('mdia',concat(hdlr(kind),box('minf',box('stbl',stsd(kind)))))));
}
function fragmentedFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const trex=(id:number)=>full('trex',concat(u32(id),u32(1),u32(1000),u32(4),u32(0)));
 const moov=box('moov',concat(fragmentTrack('vide',1),fragmentTrack('soun',2),box('mvex',concat(trex(1),trex(2)))));
 const traf=(id:number,offset:number)=>box('traf',concat(full('tfhd',u32(id),0x020000),box('trun',concat(new Uint8Array([0,0,0,1]),u32(1),u32(offset)))));
 const placeholder=box('moof',concat(traf(1,0),traf(2,4)));
 const start=placeholder.length+8;
 const moof=box('moof',concat(traf(1,start),traf(2,start+4)));
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(8))]);
}
const classic=await inspectMp4Tracks(classicFixture());
assert.deepEqual(classic,{hasVideoTrack:true,hasAudioTrack:true,hasVideoSamples:true,hasAudioSamples:true,videoSampleCount:1,audioSampleCount:1,videoSampleBytes:4,audioSampleBytes:4});
assert.equal((await inspectMp4Tracks(classicFixture([4],true))).hasAudioSamples,true,'4-bit stz2 samples are counted');
const empty=await inspectMp4Tracks(classicFixture([]));
assert.equal(empty.hasAudioTrack,true);
assert.equal(empty.hasAudioSamples,false,'an audio handler with zero samples is not an audio export');
const fragmented=await inspectMp4Tracks(fragmentedFixture());
assert.equal(fragmented.hasVideoSamples,true);
assert.equal(fragmented.hasAudioSamples,true);
assert.equal(fragmented.audioSampleCount,1);
assert.equal(fragmented.audioSampleBytes,4);
await assert.rejects(inspectMp4Tracks(new Blob([box('ftyp',new Uint8Array(8))])),/unvollständig/);
await assert.rejects(inspectMp4Tracks(new Blob([new Uint8Array([0,0,0,4,109,111,111,118])])),/ungültige Größe/);
console.log('mp4Tracks: stsd/stsz/stz2, stco/stsc-to-mdat ranges, fragmented moof/traf/trun and empty audio samples passed');
