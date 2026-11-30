import assert from 'node:assert/strict';
import { assertMp4TimelineMatches, inspectMp4Timeline } from '../lib/mp4Timeline.ts';
const concat=(...parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const x of parts){out.set(x,o);o+=x.length;}return out;};
const u32=(n:number)=>{const a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);return a;};
const i32=(n:number)=>{const a=new Uint8Array(4);new DataView(a.buffer).setInt32(0,n);return a;};
const i16=(n:number)=>{const a=new Uint8Array(2);new DataView(a.buffer).setInt16(0,n);return a;};
const u64=(n:number)=>{const a=new Uint8Array(8);new DataView(a.buffer).setBigUint64(0,BigInt(n));return a;};
const box=(type:string,payload:Uint8Array)=>{const a=new Uint8Array(8+payload.length);new DataView(a.buffer).setUint32(0,a.length);a.set([...type].map(c=>c.charCodeAt(0)),4);a.set(payload,8);return a;};
const full=(type:string,payload:Uint8Array,version=0,flags=0)=>box(type,concat(new Uint8Array([version,(flags>>16)&255,(flags>>8)&255,flags&255]),payload));
const mvhd=(duration:number,scale=1000)=>full('mvhd',concat(u32(0),u32(0),u32(scale),u32(duration)));
const tkhd=(id:number,duration=0)=>full('tkhd',concat(u32(0),u32(0),u32(id),u32(0),u32(duration)));
const mdhd=(duration:number,scale=1000)=>full('mdhd',concat(u32(0),u32(0),u32(scale),u32(duration)));
const hdlr=(kind:'vide'|'soun')=>full('hdlr',concat(u32(0),new TextEncoder().encode(kind),new Uint8Array(4)));
const stsd=(kind:'vide'|'soun')=>full('stsd',concat(u32(1),box(kind==='vide'?'avc1':'mp4a',new Uint8Array())));
const stsz=(count:number)=>full('stsz',concat(u32(0),u32(count),...Array.from({length:count},()=>u32(4))));
const stts=(count:number,delta:number)=>full('stts',concat(u32(count?1:0),...(count?[u32(count),u32(delta)]:[])));
function classicTrack(kind:'vide'|'soun',id:number,duration:number,elst=false,cttsVersion:number|null=null){
 const ctts=cttsVersion===null?new Uint8Array():full('ctts',concat(u32(1),u32(1),cttsVersion===0?u32(10):i32(-10)),cttsVersion??0);
 const tables=concat(stsd(kind),stsz(1),stts(1,duration),ctts);
 const edit=elst?box('edts',full('elst',concat(u32(1),u32(duration),i32(0),i16(1),i16(0)))):new Uint8Array();
 return box('trak',concat(tkhd(id,duration),edit,box('mdia',concat(mdhd(duration),hdlr(kind),box('minf',box('stbl',tables))))));
}
function classic(duration=1000,audioDuration=1000,withEdit=false,cttsVersion:number|null=null){
 return new Blob([box('ftyp',new Uint8Array(8)),box('moov',concat(mvhd(duration),classicTrack('vide',1,duration,false,cttsVersion),classicTrack('soun',2,audioDuration,withEdit))),box('mdat',new Uint8Array(8))]);
}
function versionOneFixture(){
 const movie=full('mvhd',concat(u64(0),u64(0),u32(1000),u64(1000)),1);
 const video=box('trak',concat(full('tkhd',concat(u64(0),u64(0),u32(1),u32(0),u64(1000)),1),box('mdia',concat(full('mdhd',concat(u64(0),u64(0),u32(1000),u64(1000)),1),hdlr('vide'),box('minf',box('stbl',concat(stsd('vide'),stsz(1),stts(1,1000))))))));
 return new Blob([box('ftyp',new Uint8Array(8)),box('moov',concat(movie,video)),box('mdat',new Uint8Array(4))]);
}
const v1Report=await inspectMp4Timeline(versionOneFixture());
assert.equal(v1Report.video.durationSec,1,'version-1 64-bit mvhd/tkhd/mdhd timestamps are parsed safely');
const classicReport=await inspectMp4Timeline(classic());
assertMp4TimelineMatches(classicReport,1,true);
assert.equal(classicReport.video.durationSec,1);
assert.equal(classicReport.audio?.durationSec,1);
assert.equal(classicReport.avDurationDeltaSec,0);
assert.equal((await inspectMp4Timeline(classic(1000,1000,false,0))).video.durationSec,1,'version-0 unsigned ctts offsets are validated');
assert.equal((await inspectMp4Timeline(classic(1000,1000,false,1))).video.durationSec,1,'version-1 signed ctts offsets are validated');
assertMp4TimelineMatches(await inspectMp4Timeline(classic(1200000,1200000)),1200,true);
assert.equal((await inspectMp4Timeline(classic(1000,1000,true))).video.durationSec,1,'simple rate-1 edit list is interpreted');
await assert.rejects(async()=>assertMp4TimelineMatches(await inspectMp4Timeline(classic(900,900)),1,true),/kürzer oder länger/);
await assert.rejects(async()=>assertMp4TimelineMatches(await inspectMp4Timeline(classic(1000,600)),1,true),/nicht ausreichend synchron/);
await assert.rejects(inspectMp4Timeline(classic(1000,1000).slice(0,40)),/abgeschnitten|fehlt|ungültig/);

const fragmentTrack=(kind:'vide'|'soun',id:number)=>box('trak',concat(tkhd(id),box('mdia',concat(mdhd(0),hdlr(kind),box('minf',box('stbl',concat(stsd(kind),stsz(0),stts(0,0))))))));
const trex=(id:number)=>full('trex',concat(u32(id),u32(1),u32(1000),u32(4),u32(0)));
const tfhd=(id:number)=>full('tfhd',u32(id),0,0x020000);
const tfdt=(base:number,version=0)=>full('tfdt',version?u64(base):u32(base),version);
const trun=(count=1)=>full('trun',u32(count));
function fragment(id:number,base:number){return box('moof',box('traf',concat(tfhd(id),tfdt(base),trun())));}
function fragmented(gap=false,versionOneTfdt=false,initialBase=0){
 const init=box('moov',concat(mvhd(2000),fragmentTrack('vide',1),fragmentTrack('soun',2),box('mvex',concat(trex(1),trex(2)))));
 const m1=box('moof',concat(box('traf',concat(tfhd(1),tfdt(initialBase,versionOneTfdt?1:0),trun())),box('traf',concat(tfhd(2),tfdt(0),trun()))));
 const m2=box('moof',concat(box('traf',concat(tfhd(1),tfdt(initialBase+(gap?1100:1000),versionOneTfdt?1:0),trun())),box('traf',concat(tfhd(2),tfdt(initialBase+1000,versionOneTfdt?1:0),trun()))));
 return new Blob([box('ftyp',new Uint8Array(8)),init,m1,box('mdat',new Uint8Array(8)),m2,box('mdat',new Uint8Array(8))]);
}
function tfhdDurationOverrideFixture(){
 const init=box('moov',concat(mvhd(500),fragmentTrack('vide',1),box('mvex',trex(1))));
 const header=full('tfhd',concat(u32(1),u32(500)),0,0x020008);
 const traf=box('traf',concat(header,tfdt(0),trun()));
 return new Blob([box('ftyp',new Uint8Array(8)),init,box('moof',traf),box('mdat',new Uint8Array(4))]);
}
function trunDurationOverrideFixture(){
 const init=box('moov',concat(mvhd(750),fragmentTrack('vide',1),box('mvex',trex(1))));
 const traf=box('traf',concat(tfhd(1),tfdt(0),full('trun',concat(u32(1),u32(750)),0,0x100)));
 return new Blob([box('ftyp',new Uint8Array(8)),init,box('moof',traf),box('mdat',new Uint8Array(4))]);
}
assert.equal((await inspectMp4Timeline(trunDurationOverrideFixture())).video.durationSec,0.75,'per-sample trun duration overrides tfhd/trex defaults');
const tfhdOverride=await inspectMp4Timeline(tfhdDurationOverrideFixture());
assert.equal(tfhdOverride.video.durationSec,0.5,'tfhd default_sample_duration overrides trex');
const fragmentedReport=await inspectMp4Timeline(fragmented());
assert.equal((await inspectMp4Timeline(fragmented(false,true))).video.durationSec,2,'version-1 64-bit tfdt is supported');
assertMp4TimelineMatches(fragmentedReport,2,true);
assert.equal(fragmentedReport.video.sampleCount,2);
assert.equal(fragmentedReport.audio?.sampleCount,2);
await assert.rejects(inspectMp4Timeline(fragmented(true)),/Lücke oder Überlappung/);
await assert.rejects(inspectMp4Timeline(fragmented(false,false,250)),/beginnt nicht bei null/);
console.log('mp4Timeline: classic stts/ctts timing, edit lists, fragment tfdt/trun defaults, discontinuity, A/V sync and 20-minute duration passed');
