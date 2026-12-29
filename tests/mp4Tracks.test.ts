import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ensureRecordedMp4Aac, inspectMp4Tracks, reservedMp4Index } from '../lib/mp4Tracks.ts';
import { interleaveSpokenStart } from '../src/zero/studio/spokenStart.ts';
const concat=(...parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;};
const u32=(n:number)=>{const a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);return a;};
const box=(type:string,payload:Uint8Array)=>{const a=new Uint8Array(8+payload.length);new DataView(a.buffer).setUint32(0,a.length);a.set([...type].map(c=>c.charCodeAt(0)),4);a.set(payload,8);return a;};
const full=(type:string,payload:Uint8Array,flags=0)=>box(type,concat(new Uint8Array([0,(flags>>16)&255,(flags>>8)&255,flags&255]),payload));
const tkhd=(id:number)=>box('tkhd',concat(new Uint8Array(12),u32(id)));
const hdlr=(kind:'vide'|'soun')=>full('hdlr',concat(new Uint8Array(4),new TextEncoder().encode(kind),new Uint8Array(4)));

const descriptor=(tag:number,payload:Uint8Array)=>concat(new Uint8Array([tag,payload.length]),payload);
const avcConfig=()=>box('avcC',new Uint8Array([1,0x42,0,0x1e,0xff,0xe1,0,4,0x67,0x42,0,0x1e,1,0,2,0x68,0xce]));
const aacEsds=()=>{
 const asc=descriptor(5,new Uint8Array([0x11,0x90]));
 const decoder=descriptor(4,concat(new Uint8Array([0x40,0x15,0,0,0,0,0,0,0,0,0,0,0]),asc));
 const sl=descriptor(6,new Uint8Array([2]));
 return full('esds',descriptor(3,concat(new Uint8Array([0,1,0]),decoder,sl)));
};
const sampleEntryPayload=(kind:'vide'|'soun',dataReferenceIndex=1)=>{
 const entry=new Uint8Array(kind==='vide'?78:28);
 const view=new DataView(entry.buffer);
 view.setUint16(6,dataReferenceIndex);
 if(kind==='vide'){view.setUint16(24,640);view.setUint16(26,360);return concat(entry,avcConfig());}
 view.setUint16(16,2);view.setUint16(18,16);view.setUint32(24,48000*65536);
 return concat(entry,aacEsds());
};
const stsd=(kind:'vide'|'soun')=>full('stsd',concat(u32(1),box(kind==='soun'?'mp4a':'avc1',sampleEntryPayload(kind))));
const opusStsd=()=>full('stsd',concat(u32(1),box('Opus',concat(sampleEntryPayload('soun').slice(0,28),box('dOps',new Uint8Array([0,2,1,56,0,0,187,128,0,0,0]))))));

const stsz=(sizes:number[])=>full('stsz',concat(u32(0),u32(sizes.length),...sizes.map(u32)));
const stz2=(sizes:number[])=>{const packed=new Uint8Array(Math.ceil(sizes.length/2));sizes.forEach((s,i)=>packed[Math.floor(i/2)]|=(i%2===0?s<<4:s));return full('stz2',concat(new Uint8Array([0,0,0,4]),u32(sizes.length),packed));};
const stco=(offset:number)=>full('stco',concat(u32(1),u32(offset)));
const stsc=(descriptionIndex=1)=>full('stsc',concat(u32(1),u32(1),u32(1),u32(descriptionIndex)));
function classicTrack(kind:'vide'|'soun',id:number,offset:number,sizes:number[],compact=false,descriptionIndex=1,opus=false){
 const table=concat(opus?opusStsd():stsd(kind),compact?stz2(sizes):stsz(sizes),stco(offset),stsc(descriptionIndex));
 return box('trak',concat(tkhd(id),box('mdia',concat(hdlr(kind),box('minf',box('stbl',table))))));
}
function spokenFixture(audioRuns = [6, 6, 1], reserve = 80) {
  const head = box('ftyp', new Uint8Array(16));
  const pad = box('free', new Uint8Array(reserve));
  const audioCount = audioRuns.reduce((a,b) => a+b, 0);
  const audioSizes = Array.from({length:audioCount}, (_,i) => 1 + i % 3);
  const bytes = (samples: number) => audioSizes.slice(0, samples).reduce((a,b) => a+b, 0);
  const voice = Uint8Array.from({length:bytes(audioCount)}, (_,i) => i+1);
  const frame = Uint8Array.of(240,241,242,243,244,245,246);
  const first = bytes(audioRuns[0]);
  const metadata = (at: number) => {
    const chunks = audioRuns.map((_,i) => at + (i ? bytes(audioRuns.slice(0,i).reduce((a,b) => a+b,0)) + frame.length : 0));
    const changes = audioRuns.flatMap((n,i) => n === audioRuns[i-1] ? [] : [u32(i+1),u32(n),u32(1)]);
    const samples = concat(stsd('soun'),stsz(audioSizes),full('stsc',concat(u32(changes.length/3),...changes)),
      full('stco',concat(u32(chunks.length),...chunks.map(u32))));
    const sound = box('trak',concat(tkhd(2),box('mdia',concat(hdlr('soun'),box('minf',box('stbl',samples))))));
    return box('moov',concat(classicTrack('vide',1,at+first,[frame.length]),sound));
  };
  const at = head.length + metadata(0).length + pad.length + 8;
  const raw = concat(head,metadata(at),pad,box('mdat',concat(voice.slice(0,first),frame,voice.slice(first))));
  return { at, raw, voice, frame };
}

test('interleave only the first two AAC packets before AVC, preserving samples and later offsets', async () => {
  for (const runs of [[6,6,1],[6,1],[24],[24,24,24],[4,4],[3]]) {
    const {at,raw,voice,frame} = spokenFixture(runs);
    const original = new Blob([raw], {type:'video/mp4'});
    const prefix = raw.slice(0,at); // no media data in RAM
    const before = reservedMp4Index(prefix,raw.length);
    const result = interleaveSpokenStart(prefix,original);
    assert.deepEqual(prefix,raw.slice(0,at));
    assert.equal(result.size,original.size);
    assert.equal(result.type,'video/mp4');
    const data = new Uint8Array(await result.arrayBuffer());
    const after = reservedMp4Index(data,data.length);
    assert.deepEqual(after.audio.sizes,before.audio.sizes);
    assert.deepEqual(after.audio.offsets.slice(2),before.audio.offsets.slice(1));
    assert.equal(after.audio.count,2);
    assert.equal(after.video.start,at+3);
    assert.equal(after.audio.offsets[1],after.video.end);
    assert.deepEqual(data.slice(at),concat(voice.slice(0,3),frame,voice.slice(3)));
    assert.deepEqual(await inspectMp4Tracks(result),await inspectMp4Tracks(original));
    assert.equal(interleaveSpokenStart(data,result),result);
  }
});

test('reject a truncated header, unavailable reserved space and ambiguous initial sample ranges', () => {
  const {at,raw} = spokenFixture();
  const original = new Blob([raw]);
  assert.throws(() => interleaveSpokenStart(raw.slice(0,at-1),original));
  const short = spokenFixture([6,6], 15).raw;
  assert.throws(() => interleaveSpokenStart(short,new Blob([short])),/Platz/);
  const {video,audio} = reservedMp4Index(raw,raw.length);
  for (const [pos,value] of [[video.stco.offset+16,video.start-1],[audio.stco.offset+20,video.end-1],
    [audio.stco.offset+16,at-1],[audio.stsc.offset+20,9999]]) {
    const bad=raw.slice();
    new DataView(bad.buffer).setUint32(pos,value);
    assert.throws(() => interleaveSpokenStart(bad,new Blob([bad])));
  }
  const compact = spokenFixture([2,1]).raw;
  const compactBlob = new Blob([compact]);
  assert.equal(interleaveSpokenStart(compact,compactBlob),compactBlob);
});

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

function trex(id:number,descriptionIndex=1,defaultSize=4,defaultFlags=0){
 return full('trex',concat(u32(id),u32(descriptionIndex),u32(1000),u32(defaultSize),u32(defaultFlags)));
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


function u64(n:number){
 const a=new Uint8Array(8);new DataView(a.buffer).setBigUint64(0,BigInt(n));return a;
}
function fragmentedExplicitBaseFixture(negativeOffset=false,bothBaseFlags=false){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1,1,4))));
 const baseFlags=0x000001|(bothBaseFlags?0x020000:0);
 const placeholder=box('moof',box('traf',concat(tfhd(1,baseFlags,[u64(0)]),trun(1,negativeOffset?1:0,negativeOffset?-4:undefined))));
 const moofOffset=ftyp.length+moov.length;
 const payloadStart=moofOffset+placeholder.length+8;
 const base=negativeOffset?payloadStart+4:payloadStart;
 const traf=box('traf',concat(tfhd(1,baseFlags,[u64(base)]),trun(1,negativeOffset?1:0,negativeOffset?-4:undefined)));
 const moof=box('moof',traf);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(8))]);
}
const explicitBase=await inspectMp4Tracks(fragmentedExplicitBaseFixture());
assert.equal(explicitBase.videoSampleBytes,4,'absolute tfhd base_data_offset points to the exact mdat payload');
const signedBackOffset=await inspectMp4Tracks(fragmentedExplicitBaseFixture(true));
assert.equal(signedBackOffset.videoSampleBytes,4,'negative signed trun.data_offset resolves relative to an absolute tfhd base');
const bothBaseFlags=await inspectMp4Tracks(fragmentedExplicitBaseFixture(false,true));
assert.equal(bothBaseFlags.videoSampleBytes,4,'base_data_offset takes precedence when default-base-is-moof is also set, as specified');

function fragmentedTwoMdatsOneMoofFixture(overlap=false){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),fragmentTrack('soun',2),box('mvex',concat(trex(1),trex(2)))));
 const make=(first:number,second:number)=>box('moof',concat(
  box('traf',concat(tfhd(1,0x020000),trun(1,1,first))),
  box('traf',concat(tfhd(2,0x020000),trun(1,1,second)))
 ));
 const placeholder=make(0,0);
 const firstOffset=placeholder.length+8;
 const secondOffset=overlap?firstOffset:firstOffset+12;
 return new Blob([ftyp,moov,make(firstOffset,secondOffset),box('mdat',new Uint8Array(4)),box('mdat',new Uint8Array(4))]);
}
const splitMdat=await inspectMp4Tracks(fragmentedTwoMdatsOneMoofFixture());
assert.equal(splitMdat.videoSampleBytes,4);
assert.equal(splitMdat.audioSampleBytes,4,'one moof may reference multiple following mdat payloads');
await assert.rejects(inspectMp4Tracks(fragmentedTwoMdatsOneMoofFixture(true)),/überlappen/);

function fragmentedWrongMdatOrderFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1))));
 const make=(offset:number)=>box('moof',box('traf',concat(tfhd(1,0x020000),trun(1,1,offset))));
 const placeholder=make(0);
 const moof1=make(placeholder.length+8+placeholder.length+8+4);
 const moof2=make(placeholder.length+8);
 return new Blob([ftyp,moov,moof1,moof2,box('mdat',new Uint8Array(4)),box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(fragmentedWrongMdatOrderFixture()),/zugehörige mdat-Box/);

function fragmentedTooShortMdatFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1,1,8))));
 const placeholder=box('moof',box('traf',concat(tfhd(1,0x020000),trun(1,1,0))));
 const moof=box('moof',box('traf',concat(tfhd(1,0x020000),trun(1,1,placeholder.length+8))));
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(fragmentedTooShortMdatFixture()),/zugehörige mdat-Nutzdatenbox/);

function fragmentedTrailingTrunFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1))));
 const make = (offset: number) => box('moof', box('traf', concat(
   tfhd(1, 0x020000), full('trun', concat(u32(1), u32(offset), u32(1234)), 1),
 )));
 const moof = make(make(0).length + 8);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(fragmentedTrailingTrunFixture()),/trun.*Zusatzdaten/);

console.log('mp4Tracks byte mapping: absolute/signed offsets, multi-mdat-per-moof, fragment-to-mdat order, overlap and truncated payload rejection covered');


function classicInvalidRangeFixture(overlap=false){
 const ftyp=box('ftyp',new Uint8Array(16));
 const placeholder=box('moov',concat(classicTrack('vide',1,0,[4]),classicTrack('soun',2,0,[4])));
 const dataStart=ftyp.length+placeholder.length+8;
 const moov=box('moov',concat(
  classicTrack('vide',1,overlap?dataStart:dataStart+5,[4]),
  classicTrack('soun',2,dataStart,[4])
 ));
 return new Blob([ftyp,moov,box('mdat',new Uint8Array(8))]);
}
await assert.rejects(inspectMp4Tracks(classicInvalidRangeFixture()),/mdat-Nutzdatenbox/);
await assert.rejects(inspectMp4Tracks(classicInvalidRangeFixture(true)),/überlappen/);
console.log('mp4Tracks classic mapping: out-of-range and overlapping stco chunk references rejected');


function classicMultipleDescriptionFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const entryOne=sampleEntryPayload('vide'),entryTwo=sampleEntryPayload('vide');const stsdTwo=full('stsd',concat(u32(2),box('avc1',entryOne),box('avc3',entryTwo)));
 const table=concat(stsdTwo,stsz([4]),stco(0),stsc(2));
 const placeholder=box('moov',box('trak',concat(tkhd(1),box('mdia',concat(hdlr('vide'),box('minf',box('stbl',table)))))));
 const dataStart=ftyp.length+placeholder.length+8;
 const finalTable=concat(stsdTwo,stsz([4]),stco(dataStart),stsc(2));
 const moov=box('moov',box('trak',concat(tkhd(1),box('mdia',concat(hdlr('vide'),box('minf',box('stbl',finalTable)))))));
 return new Blob([ftyp,moov,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(classicMultipleDescriptionFixture()),/genau eine.*Sample-Beschreibung/);

function fragmentedTfhdTrailingFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1))));
 const make=(offset:number)=>box('moof',box('traf',concat(tfhd(1,0x020000,[u32(0xdecafbad)]),trun(1,1,offset))));
 const placeholder=make(0), moof=make(placeholder.length+8);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(fragmentedTfhdTrailingFixture()),/tfhd.*Zusatzdaten/);
console.log('mp4Tracks strict descriptors: multi-entry stsd and trailing tfhd bytes fail closed');


function classicDataReferenceFixture(location = new Uint8Array(), flags = 1) {
 const ftyp=box('ftyp',new Uint8Array(16));
 const entry=sampleEntryPayload('vide');
 const stsdTable=full('stsd',concat(u32(1),box('avc1',entry)));
 const reference = full('url ', location, flags);
 const dinf=box('dinf',full('dref',concat(u32(1),reference)));
 const table=concat(stsdTable,stsz([4]),stco(0),stsc(1));
 const placeholder=box('moov',box('trak',concat(tkhd(1),box('mdia',concat(hdlr('vide'),box('minf',concat(dinf,box('stbl',table))))))));
 const dataStart=ftyp.length+placeholder.length+8;
 const finalTable=concat(stsdTable,stsz([4]),stco(dataStart),stsc(1));
 const moov=box('moov',box('trak',concat(tkhd(1),box('mdia',concat(hdlr('vide'),box('minf',concat(dinf,box('stbl',finalTable))))))));
 return new Blob([ftyp,moov,box('mdat',new Uint8Array(4))]);
}
assert.equal((await inspectMp4Tracks(classicDataReferenceFixture())).hasVideoSamples, true);
assert.equal((await inspectMp4Tracks(classicDataReferenceFixture(new Uint8Array([0])))).hasVideoSamples, true);
const externalLocation = new TextEncoder().encode('https://external.example/media');
await assert.rejects(inspectMp4Tracks(classicDataReferenceFixture(externalLocation, 0)), /externe oder nicht unterstützte Datenreferenz/);
await assert.rejects(inspectMp4Tracks(classicDataReferenceFixture(externalLocation, 1)), /externe oder nicht unterstützte Datenreferenz/);
console.log('mp4Tracks data references: local self-contained url accepted; external url rejected');


function encryptedFragmentFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1))));
 const traf=box('traf',concat(tfhd(1,0x020000),trun(1,1,0),box('senc',new Uint8Array(4))));
 const placeholder=box('moof',traf);
 const dataOffset=placeholder.length+8;
 const actual=box('moof',box('traf',concat(tfhd(1,0x020000),trun(1,1,dataOffset),box('senc',new Uint8Array(4)))));
 return new Blob([ftyp,moov,actual,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(encryptedFragmentFixture()),/verschlüsselte\/auxiliary/);
console.log('mp4Tracks encrypted auxiliary metadata fails closed');


function findFourcc(bytes:Uint8Array,name:string){
 const needle=[...name].map(c=>c.charCodeAt(0));
 for(let i=0;i<=bytes.length-needle.length;i++) if(needle.every((v,j)=>bytes[i+j]===v)) return i;
 return -1;
}
function replaceFourcc(bytes:Uint8Array,from:string,to:string){
 const copy=bytes.slice(),at=findFourcc(copy,from);assert.notEqual(at,-1,from+' exists in fixture');
 copy.set([...to].map(c=>c.charCodeAt(0)),at);return new Blob([copy]);
}
const validClassicBytes=new Uint8Array(await classicFixture().arrayBuffer());
const decoderConfigAt = findFourcc(validClassicBytes, 'esds') + 15;
assert.deepEqual([...validClassicBytes.slice(decoderConfigAt, decoderConfigAt + 2)], [0x40, 0x15]);
const withDecoderConfig = (objectType: number, stream: number) => {
  const bytes = validClassicBytes.slice();
  bytes.set([objectType, stream], decoderConfigAt);
  return new Blob([bytes]);
};
assert.equal((await inspectMp4Tracks(withDecoderConfig(0x67, 0x15))).hasAudioSamples, true);
assert.equal((await inspectMp4Tracks(withDecoderConfig(0x40, 0x14))).hasAudioSamples, true);
await assert.rejects(inspectMp4Tracks(withDecoderConfig(0x40, 0x10)), /Objekttyp 0x40, Streamkennung 0x10/);
await assert.rejects(inspectMp4Tracks(withDecoderConfig(0x40, 0x16)), /Objekttyp 0x40, Streamkennung 0x16/);
await assert.rejects(inspectMp4Tracks(withDecoderConfig(0x66, 0x15)), /Objekttyp 0x66, Streamkennung 0x15/);
await assert.rejects(inspectMp4Tracks(withDecoderConfig(0x67, 0x17)), /Objekttyp 0x67, Streamkennung 0x17/);
const avc3Variant=await inspectMp4Tracks(replaceFourcc(validClassicBytes,'avc1','avc3'));
assert.equal(avc3Variant.hasVideoSamples,true,'valid avc3 in-band-capable sample entry variant is accepted');
await assert.rejects(inspectMp4Tracks(replaceFourcc(validClassicBytes,'avcC','free')),/avc1\/avc3 benötigt genau eine avcC/);
await assert.rejects(inspectMp4Tracks(replaceFourcc(validClassicBytes,'esds','free')),/mp4a benötigt genau eine esds/);
const mismatchedAvc=validClassicBytes.slice();
const avcAt=findFourcc(mismatchedAvc,'avcC');
mismatchedAvc[avcAt+5]=0x64; // avcC profile no longer matches SPS profile_idc
await assert.rejects(inspectMp4Tracks(new Blob([mismatchedAvc])),/SPS-NAL passt nicht/);
const mismatchedAac=validClassicBytes.slice();
mismatchedAac[decoderConfigAt+1]=0x14;
let ascAt=-1;for(let i=0;i<=mismatchedAac.length-4;i++)if(mismatchedAac[i]===5&&mismatchedAac[i+1]===2&&mismatchedAac[i+2]===0x11&&mismatchedAac[i+3]===0x90){ascAt=i;break;}
assert.notEqual(ascAt,-1,'AAC AudioSpecificConfig fixture exists');
mismatchedAac[ascAt+2]=0x12;mismatchedAac[ascAt+3]=0x10; // change AAC sampling frequency to 44.1 kHz, sample entry remains 48 kHz
await assert.rejects(inspectMp4Tracks(new Blob([mismatchedAac])),/stimmt nicht mit AAC AudioSpecificConfig überein/);

function classicNoSyncFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const track=(offset:number)=>box('trak',concat(tkhd(1),box('mdia',concat(hdlr('vide'),box('minf',box('stbl',concat(stsd('vide'),stsz([4]),stco(offset),stsc(1),full('stss',u32(0)))))))));
 const placeholder=box('moov',track(0)),start=ftyp.length+placeholder.length+8;
 return new Blob([ftyp,box('moov',track(start)),box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(classicNoSyncFixture()),/beginnt nicht mit einem nachweisbaren Sync/);

function fragmentedNonSyncFixture(){
 const ftyp=box('ftyp',new Uint8Array(16));
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',trex(1))));
 const make=(offset:number)=>box('moof',box('traf',concat(tfhd(1,0x020000),full('trun',concat(u32(1),u32(offset),u32(0x00010000)),0x000005))));
 const placeholder=make(0),moof=make(placeholder.length+8);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(fragmentedNonSyncFixture()),/beginnt nicht mit einem nachweisbaren Sync/);
const noMvex=await fragmentedFixture().arrayBuffer();
await assert.rejects(inspectMp4Tracks(replaceFourcc(new Uint8Array(noMvex),'mvex','free')),/mvex-Initialisierungscontainer/);
const noTrex=await fragmentedFixture().arrayBuffer();
await assert.rejects(inspectMp4Tracks(replaceFourcc(new Uint8Array(noTrex),'trex','free')),/trex-Default für jeden/);
console.log('mp4Tracks codec validation: avcC/SPS/PPS, AAC esds/ASC, codec consistency, sync-start and fragmented initialization rejection covered');

function fragmentedDefaultNonSyncFixture(source:'tfhd'|'trex'){
 const ftyp=box('ftyp',new Uint8Array(16));
 const defaults=source==='trex'?trex(1,1,4,0x00010000):trex(1);
 const moov=box('moov',concat(fragmentTrack('vide',1),box('mvex',defaults)));
 const tfhdFlags=source==='tfhd'?0x020020:0x020000;
 const fields=source==='tfhd'?[u32(0x00010000)]:[];
 const make=(offset:number)=>box('moof',box('traf',concat(tfhd(1,tfhdFlags,fields),trun(1,1,offset))));
 const placeholder=make(0),moof=make(placeholder.length+8);
 return new Blob([ftyp,moov,moof,box('mdat',new Uint8Array(4))]);
}
await assert.rejects(inspectMp4Tracks(fragmentedDefaultNonSyncFixture('tfhd')),/beginnt nicht mit einem nachweisbaren Sync/);
await assert.rejects(inspectMp4Tracks(fragmentedDefaultNonSyncFixture('trex')),/beginnt nicht mit einem nachweisbaren Sync/);

const initOrderBytes=new Uint8Array(await fragmentedFixture().arrayBuffer());
const view=new DataView(initOrderBytes.buffer,initOrderBytes.byteOffset,initOrderBytes.byteLength);
const ftypLength=view.getUint32(0),moovLength=view.getUint32(ftypLength);
const moofOffset=ftypLength+moovLength,moofLength=view.getUint32(moofOffset);
const moovAfterFragment=concat(
 initOrderBytes.slice(0,ftypLength),
 initOrderBytes.slice(moofOffset,moofOffset+moofLength),
 initOrderBytes.slice(moofOffset+moofLength),
 initOrderBytes.slice(ftypLength,moofOffset)
);
await assert.rejects(inspectMp4Tracks(new Blob([moovAfterFragment])),/moov-Initialisierung vor dem ersten moof/);
const unknownFragmentTrack=new Uint8Array(await fragmentedFixture().arrayBuffer());
const unknownTfhdAt=findFourcc(unknownFragmentTrack,'tfhd');
assert.notEqual(unknownTfhdAt,-1);
new DataView(unknownFragmentTrack.buffer).setUint32(unknownTfhdAt+8,99);
await assert.rejects(inspectMp4Tracks(new Blob([unknownFragmentTrack])),/unbekannten Track/);

{
  const controller = new AbortController();
  const slow = classicFixture();
  const nativeSlice = slow.slice.bind(slow);
  let finishRead!: () => void;
  Object.defineProperty(slow, 'slice', { configurable: true, value: (...args: Parameters<Blob['slice']>) => {
    const part = nativeSlice(...args);
    return { arrayBuffer: () => new Promise<ArrayBuffer>((resolve) => {
      finishRead = () => { void part.arrayBuffer().then(resolve); };
    }) } as unknown as Blob;
  }});
  const pending = inspectMp4Tracks(slow, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error: Error) => error.name === 'AbortError');
  finishRead();
}
{
  const fragmentedSlow = fragmentedFixture();
  const ftypHeader = new Uint8Array(await fragmentedSlow.slice(0, 8).arrayBuffer());
  const ftypSize = new DataView(ftypHeader.buffer, ftypHeader.byteOffset).getUint32(0);
  const moovHeader = new Uint8Array(await fragmentedSlow.slice(ftypSize, ftypSize + 8).arrayBuffer());
  const moovSize = new DataView(moovHeader.buffer, moovHeader.byteOffset).getUint32(0);
  const moofOffset = ftypSize + moovSize;
  const moofHeader = new Uint8Array(await fragmentedSlow.slice(moofOffset, moofOffset + 8).arrayBuffer());
  const moofSize = new DataView(moofHeader.buffer, moofHeader.byteOffset).getUint32(0);
  const nativeFragmentSlice = fragmentedSlow.slice.bind(fragmentedSlow);
  let finishFragmentRead!: () => void;
  const { promise: fragmentReadStarted, resolve: markFragmentReadStarted } = Promise.withResolvers<void>();
  Object.defineProperty(fragmentedSlow, 'slice', { configurable: true, value: (...args: Parameters<Blob['slice']>) => {
    const part = nativeFragmentSlice(...args);
    if (args[0] === moofOffset && args[1] === moofOffset + moofSize) {
      return { arrayBuffer: () => new Promise<ArrayBuffer>((resolve) => {
        finishFragmentRead = () => { void part.arrayBuffer().then(resolve); };
        markFragmentReadStarted();
      }) } as unknown as Blob;
    }
    return part;
  }});
  const fragmentController = new AbortController();
  const fragmentPending = inspectMp4Tracks(fragmentedSlow, fragmentController.signal);
  await Promise.race([fragmentReadStarted, fragmentPending.then(() => {
    throw new Error('The parser did not read the deferred moof metadata.');
  })]);
  fragmentController.abort();
  await assert.rejects(fragmentPending, (error: Error) => error.name === 'AbortError',
    'abort while reading fragmented moof sample metadata rejects promptly');
  finishFragmentRead();

  const tooLarge = classicFixture();
  Object.defineProperty(tooLarge, 'size', { configurable: true, value: 220 * 1024 * 1024 + 1 });
  await assert.rejects(inspectMp4Tracks(tooLarge), /220-MiB/);
}


// A valid sample range for each declared track, but an ambiguous output.
function duplicateVideoFixture(opus=false) {
  const ftyp = box('ftyp', new Uint8Array(16));
  const makeMoov = (start: number) => box('moov', concat(
    classicTrack('vide', 1, start, [4]),
    classicTrack('vide', 2, start + 4, [4]),
    classicTrack('soun', 3, start + 8, [4], false, 1, opus),
  ));
  const moov = makeMoov(ftyp.length + makeMoov(0).length + 8);
  return new Blob([ftyp, moov, box('mdat', new Uint8Array(12))]);
}
function duplicateTrackHeaderFixture() {
  const ftyp = box('ftyp', new Uint8Array(16));
  const makeMoov = (start: number) => box('moov', box('trak', concat(
    tkhd(1), tkhd(2), box('mdia', concat(hdlr('vide'), box('minf', box('stbl', concat(
      stsd('vide'), stsz([4]), stco(start), stsc(),
    ))))),
  )));
  const moov = makeMoov(ftyp.length + makeMoov(0).length + 8);
  return new Blob([ftyp, moov, box('mdat', new Uint8Array(4))]);
}
test('MP4 track inspection rejects multiple separately mapped video tracks', async () => {
  await assert.rejects(inspectMp4Tracks(duplicateVideoFixture()), /Videospur|Videotrack/);
});
test('MP4 track inspection rejects competing track identities before audio repair', async () => {
  await assert.rejects(inspectMp4Tracks(duplicateTrackHeaderFixture()), /tkhd/);
});


function classicOpusFixture(withVideo=true) {
  const ftyp = box('ftyp', new Uint8Array(16));
  const makeMoov = (start: number) => box('moov', concat(
    ...(withVideo ? [classicTrack('vide', 1, start, [4])] : []),
    classicTrack('soun', 2, start + (withVideo ? 4 : 0), [4], false, 1, true),
  ));
  const moov = makeMoov(ftyp.length + makeMoov(0).length + 8);
  return new Blob([ftyp, moov, box('mdat', new Uint8Array(withVideo ? 8 : 4))]);
}

test('native AAC is preserved as the original Blob without loading a converter', async () => {
  const source = classicFixture();
  const result = await ensureRecordedMp4Aac(source, new AbortController().signal, async () => {
    throw Error('native AAC must never enter the converter');
  });
  assert.equal(result.blob, source);
  assert.deepEqual(result.tracks, await inspectMp4Tracks(source));
});
test('an explicit Opus entry dispatches conversion once and checks its returned AAC metadata', async () => {
  // A complete temporary Opus sample layout; payload bytes here are
  // metadata-test placeholders, not actual audio decoding evidence.
  const source = classicOpusFixture();
  await assert.rejects(inspectMp4Tracks(source), /AAC-LC/);
  const output = classicFixture();
  const signal = new AbortController().signal;
  let conversions = 0;
  const result = await ensureRecordedMp4Aac(source, signal, async (input, receivedSignal) => {
    assert.equal(input, source); assert.equal(receivedSignal, signal);
    conversions++; return output;
  });
  assert.equal(conversions, 1);
  assert.equal(result.blob, output);
  assert.ok(result.tracks.hasAudioSamples && result.tracks.hasVideoSamples);
  await assert.rejects(ensureRecordedMp4Aac(source, signal, async () => source), /AAC-LC/);
  await assert.rejects(ensureRecordedMp4Aac(source, signal, async () => classicFixture([])), /vollständige/);
});
test('damaged AAC or ambiguous source tracks never dispatch Opus repair', async () => {
  let conversions = 0;
  const brokenOpus = new Uint8Array(await classicOpusFixture().arrayBuffer());
  brokenOpus[findFourcc(brokenOpus, 'dOps') + 5] = 1; // disagrees with stereo sample entry
  const badSources = [new Blob([brokenOpus]), withDecoderConfig(0x40, 0x10), classicFixture([]),
    replaceFourcc(validClassicBytes, 'mp4a', 'alac'), duplicateTrackHeaderFixture(), duplicateVideoFixture(),
    duplicateVideoFixture(true), classicOpusFixture(false),
    replaceFourcc(validClassicBytes, 'mp4a', 'Opus'),
    replaceFourcc(new Uint8Array(await classicOpusFixture().arrayBuffer()), 'dOps', 'free')];
  for (const source of badSources) {
    await assert.rejects(ensureRecordedMp4Aac(source, new AbortController().signal, async () => {
      conversions++; return classicFixture();
    }));
  }
  assert.equal(conversions, 0);
});
test('cancelled audio repair never dispatches or releases a late converted file', async () => {
  const source = classicOpusFixture();
  const preCancelled = new AbortController(); preCancelled.abort();
  let conversions = 0;
  await assert.rejects(ensureRecordedMp4Aac(source, preCancelled.signal, async () => {
    conversions++; return classicFixture();
  }), { name: 'AbortError' });
  assert.equal(conversions, 0);
  const running = new AbortController();
  await assert.rejects(ensureRecordedMp4Aac(source, running.signal, async () => {
    conversions++; running.abort(); return classicFixture();
  }), { name: 'AbortError' });
  assert.equal(conversions, 1);
});
