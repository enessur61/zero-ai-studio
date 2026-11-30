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
const stsc=(descriptionIndex=1)=>full('stsc',concat(u32(1),u32(1),u32(1),u32(descriptionIndex)));
function classicTrack(kind:'vide'|'soun',id:number,offset:number,sizes:number[],compact=false,descriptionIndex=1){
 const table=concat(stsd(kind),compact?stz2(sizes):stsz(sizes),stco(offset),stsc(descriptionIndex));
 return box('trak',concat(tkhd(id),box('mdia',concat(hdlr(kind),box('minf',box('stbl',table))))));
}
function classicFixture(audioSizes=[4],compact=false,audioDescriptionIndex=1){
 const ftyp=box('ftyp',new Uint8Array(16));
 const placeholder=box('moov',concat(classicTrack('vide',1,0,[4]),classicTrack('soun',2,0,audioSizes,compact,audioDescriptionIndex)));
 const dataStart=ftyp.length+placeholder.length+8;
 const moov=box('moov',concat(classicTrack('vide',1,dataStart,[4]),classicTrack('soun',2,dataStart+4,audioSizes,compact,audioDescriptionIndex)));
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

function trex(id:number,descriptionIndex=1,defaultSize=4){
 return full('trex',concat(u32(id),u32(descriptionIndex),u32(1000),u32(defaultSize),u32(0)));
}
function tfhd(id:number,flags:number,fields:Uint8Array[]=[]){return full('tfhd',concat(u32(id),...fields),flags);}
function trun(count:number,flags:number,dataOffset?:number,sizes:number[]=[]){
 return full('trun',concat(u32(count),...(flags&1?[u32(dataOffset ?? 0)]:[]),...(flags&0x200?sizes.map(u32):[])),flags);
}
function fragmentedMultiRunFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),fragmentTrack('soun',2),box('mvex',concat(trex(1),trex(2)))));
 const firstTraf=box('traf',concat(tfhd(1,0x020000),trun(1,1,0),trun(1,0)));
 const secondTraf=box('traf',concat(tfhd(2,0),trun(1,0)));
 const placeholder=box('moof',concat(firstTraf,secondTraf));
 const payloadStart=placeholder.length+8;
 const videoTraf=box('traf',concat(tfhd(1,0),trun(1,1,payloadStart),trun(1,0)));
 const audioTraf=box('traf',concat(tfhd(2,0),trun(1,0)));
 const moof=box('moof',concat(videoTraf,audioTraf));
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(12))]);
}
function fragmentedMultipleMdatFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),fragmentTrack('soun',2),box('mvex',concat(trex(1),trex(2)))));
 const makeMoof=(id:number)=>{const traf=box('traf',concat(tfhd(id,0x020000),trun(1,1,0)));const placeholder=box('moof',traf);const finalTraf=box('traf',concat(tfhd(id,0x020000),trun(1,1,placeholder.length+8)));return box('moof',finalTraf);};
 const moof1=makeMoof(1), mdat1=box('mdat',new Uint8Array(4));
 const moof2=makeMoof(2), mdat2=box('mdat',new Uint8Array(4));
 return new Blob([ftyp,moov,moof1,mdat1,moof2,mdat2]);
}
function fragmentedInvalidDescriptionFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1))));
 const traf=box('traf',concat(tfhd(1,0x020002,[u32(2)]),trun(1,1,0)));
 const placeholder=box('moof',traf);
 const dataOffset=placeholder.length+8;
 const actual=box('traf',concat(tfhd(1,0x020002,[u32(2)]),trun(1,1,dataOffset)));
 const moof=box('moof',actual);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(4))]);
}

const multiRun = await inspectMp4Tracks(fragmentedMultiRunFixture());
assert.equal(multiRun.videoSampleCount,2,'a second trun without data_offset continues after the first run');
assert.equal(multiRun.audioSampleCount,1,'a later traf without explicit base offset starts after the preceding traf');
assert.equal(multiRun.hasAudioSamples,true);
const multiMdat = await inspectMp4Tracks(fragmentedMultipleMdatFixture());
assert.equal(multiMdat.videoSampleCount,1,'first moof/mdat pair is mapped independently');
assert.equal(multiMdat.audioSampleCount,1,'second moof/mdat pair is mapped independently');
await assert.rejects(inspectMp4Tracks(classicFixture([4],false,2)),/stsc.*Sample-Beschreibungsindizes/);
await assert.rejects(inspectMp4Tracks(fragmentedInvalidDescriptionFixture()),/ungültigen Sample-Beschreibungsindex/);
console.log('mp4Tracks advanced: implicit tfhd base, multiple trun, multiple moof/mdat and sample-description index guards passed');

function fragmentedTfhdDefaultsFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1,1,4))));
 const placeholder=box('moof',box('traf',concat(tfhd(1,0x020012,[u32(1),u32(6)]),trun(1,1,0))));
 const dataOffset=placeholder.length+8;
 const traf=box('traf',concat(tfhd(1,0x020012,[u32(1),u32(6)]),trun(1,1,dataOffset)));
 const moof=box('moof',traf);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(6))]);
}

const tfhdDefaults = await inspectMp4Tracks(fragmentedTfhdDefaultsFixture());
assert.equal(tfhdDefaults.videoSampleCount,1,'tfhd sample-description and default-size override is applied');
assert.equal(tfhdDefaults.videoSampleBytes,6,'tfhd default sample size takes precedence over trex default size');

function box64(type:string,payload:Uint8Array){
 const a=new Uint8Array(16+payload.length);
 const view=new DataView(a.buffer);
 view.setUint32(0,1);a.set([...type].map(c=>c.charCodeAt(0)),4);view.setBigUint64(8,BigInt(a.length));a.set(payload,16);
 return a;
}
function extendedFragmentFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1,1,4))));
 const placeholder=box64('moof',box('traf',concat(tfhd(1,0x020000),trun(1,1,0))));
 const dataOffset=placeholder.length+16;
 const moof=box64('moof',box('traf',concat(tfhd(1,0x020000),trun(1,1,dataOffset))));
 const mdat=box64('mdat',new Uint8Array(4));
 return new Blob([ftyp,moov,moof,mdat]);
}
const extended = await inspectMp4Tracks(extendedFragmentFixture());
assert.equal(extended.hasVideoSamples,true,'64-bit extended-size moof/mdat headers are supported');

const zeroMdatBytes = new Uint8Array(await classicFixture().arrayBuffer());
let topOffset = 0;
while (topOffset < zeroMdatBytes.length) {
 const view = new DataView(zeroMdatBytes.buffer,zeroMdatBytes.byteOffset,zeroMdatBytes.byteLength);
 const size = view.getUint32(topOffset);
 const type = String.fromCharCode(...zeroMdatBytes.slice(topOffset+4,topOffset+8));
 if (type === 'mdat') { view.setUint32(topOffset,0); break; }
 topOffset += size;
}
const zeroMdat = await inspectMp4Tracks(new Blob([zeroMdatBytes]));
assert.equal(zeroMdat.hasAudioSamples,true,'a final size-zero mdat extending to EOF is accepted');
console.log('mp4Tracks Safari boundaries: extended-size fragmented boxes and size-zero terminal mdat passed');
