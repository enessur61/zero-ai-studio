import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeMontageWebm } from '../lib/montageWebm.ts';

// Synthetic EBML structure and timestamp fixtures. Encoded frame payloads are
// deliberately placeholders; real browser-media decode is a separate acceptance.
const raw = (...bytes: number[]) => Buffer.from(bytes);
const join = (...parts: Uint8Array[]) => Buffer.concat(parts);
function size(value: number): Buffer {
  let length = 1;
  while (value >= 2 ** (7 * length) - 1) length++;
  const b = Buffer.alloc(length); b.writeUIntBE(value + 2 ** (7 * length), 0, length); return b;
}
const el = (id: Buffer, ...parts: Uint8Array[]) => { const data=join(...parts); return join(id,size(data.length),data); };
const unknown = (id: Buffer, ...parts: Uint8Array[]) => join(id,raw(0x01,0xff,0xff,0xff,0xff,0xff,0xff,0xff),...parts);
const header=el(raw(0x1a,0x45,0xdf,0xa3),el(raw(0x42,0x82),Buffer.from('webm')));
const segmentId=raw(0x18,0x53,0x80,0x67), infoId=raw(0x15,0x49,0xa9,0x66), clusterId=raw(0x1f,0x43,0xb6,0x75);
const scale=el(raw(0x2a,0xd7,0xb1),raw(0x0f,0x42,0x40)), app=el(raw(0x4d,0x80),Buffer.from('Chrome'));
const track=(n:number,type:number,codec:string)=>el(raw(0xae),el(raw(0xd7),raw(n)),el(raw(0x83),raw(type)),el(raw(0x86),Buffer.from(codec)));
const tracks=el(raw(0x16,0x54,0xae,0x6b),track(1,1,'V_VP9'),track(2,2,'A_OPUS'));
function time(t:number):Buffer {const b=Buffer.alloc(2);b.writeUInt16BE(t);return b;}
const block=(trackNumber:number,ts:number,flags=0x80)=>el(raw(0xa3),raw(0x80|trackNumber),time(ts),raw(flags),raw(5,7,9));
function cluster(base:number, times:number[], options:{audio?:boolean; lace?:boolean; group?:boolean; offsetField?:boolean}={}) {
  const entries:Buffer[]=[el(raw(0xe7),time(base))];
  if(options.offsetField)entries.push(el(raw(0xa7),raw(0)));
  for(const t of times){
    const frame=block(1,t,options.lace?0x86:0x80);
    entries.push(options.group?el(raw(0xa0),join(raw(0xa1),frame.subarray(1)),el(raw(0xfb),raw(0xff))):frame);
    if(options.audio!==false)entries.push(block(2,t));
  }
  return unknown(clusterId,...entries);
}
const timestamps=Array.from({length:40},(_,i)=>i*50);
const clips=join(cluster(0,timestamps,{group:true}),cluster(2000,timestamps));
function file(info=el(infoId,scale,app), data=clips, trackInfo=tracks, known=false) {
  const prefix=known?el(segmentId,info,trackInfo,data):unknown(segmentId,info,trackInfo,data);
  return new Blob([header,prefix],{type:'video/webm'});
}

test('index-free streaming WebM gains only a measured duration; encoded packets stay byte-identical', async()=>{
  const original=file(), before=Buffer.from(await original.arrayBuffer());
  const output=await finalizeMontageWebm(original,4,true);
  const after=Buffer.from(await output.arrayBuffer());
  assert.equal(after.length,before.length+11);
  const durationOffset=after.indexOf(raw(0x44,0x89,0x88));
  assert.ok(durationOffset>0);
  assert.equal(after.readDoubleBE(durationOffset+3),4000);
  assert.ok(after.subarray(after.indexOf(tracks)).equals(join(tracks,clips)));
  assert.ok(before.subarray(before.indexOf(tracks)).equals(after.subarray(after.indexOf(tracks))));
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),before);
  assert.equal(await finalizeMontageWebm(output,4,true),output,'already finalized bytes are retained');
});

test('finite duration is derived from actual packet timestamps, not blindly copied from the intended cut',async()=>{
  const early=join(cluster(0,timestamps),cluster(2000,timestamps.slice(0,-2)));
  const output=await finalizeMontageWebm(file(undefined,early),4,true);
  const bytes=Buffer.from(await output.arrayBuffer());
  assert.equal(bytes.readDoubleBE(bytes.indexOf(raw(0x44,0x89,0x88))+3),3900);
  await assert.rejects(finalizeMontageWebm(file(undefined,cluster(0,timestamps)),4,true),/WebM-Zeitachse/);
});

test('missing or wrong tracks, lacing, offset-sensitive fields, invalid sizes and unsupported codecs fail closed',async()=>{
  const cases=[
    file(undefined,clips,el(raw(0x16,0x54,0xae,0x6b),track(1,1,'V_VP9'))),
    file(undefined,clips,el(raw(0x16,0x54,0xae,0x6b),track(1,1,'V_AV1'),track(2,2,'A_OPUS'))),
    file(undefined,join(cluster(0,timestamps,{audio:false}),cluster(2000,timestamps,{audio:false}))),
    file(undefined,join(cluster(0,timestamps,{lace:true}),cluster(2000,timestamps))),
    file(undefined,join(cluster(0,timestamps,{offsetField:true}),cluster(2000,timestamps))),
    file(undefined,join(el(raw(0x11,0x4d,0x9b,0x74),raw(0)),clips)),
    file(undefined,clips,tracks,true),
    file(el(infoId,scale,app,el(raw(0xbf),raw(1,2,3,4)))),
    file(undefined,clips.subarray(0,clips.length-1)),
    file(undefined,join(cluster(0,timestamps),cluster(1000,timestamps))),
  ];
  for(const fixture of cases) await assert.rejects(finalizeMontageWebm(fixture,4,true),/WebM-Zeitachse/);
  await assert.rejects(finalizeMontageWebm(file(),4,false),/WebM-Zeitachse/);
  await assert.rejects(finalizeMontageWebm(file(),61,true),/WebM-Zeitachse/);
});

test('cancelled finalization does not return media',async()=>{
  const c=new AbortController(); c.abort();
  await assert.rejects(finalizeMontageWebm(file(),4,true,c.signal),{name:'AbortError'});
});
