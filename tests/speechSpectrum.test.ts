import { test } from 'node:test';
import assert from 'node:assert/strict';
import speech from 'espeak-ng';
import { articulateMouth, createSpectrumReader, speechCues } from '../src/zero/studio/speechSpectrum.ts';
import { automaticDialogueMouth } from '../lib/dialogueVisemes.ts';
import { castActorTrack } from '../lib/castActorFrames.mjs';

const sampleRate=22050;
async function phones(text:string) {
  const instance=await speech({print:()=>{},printErr:()=>{},
    arguments:['-b','1','-v','de+f4','-s','151','-p','53','-w','take.wav','--',text]});
  const wav=instance.FS.readFile('take.wav') as Uint8Array;
  return Float32Array.from(new Int16Array(wav.buffer,wav.byteOffset+44,(wav.length-44)/2),v=>v/32768);
}

test('German jaw rig separates real held-out M, I, A, O and U by audio alone at two levels', async()=>{
  const read=createSpectrumReader();
  const data=await phones('[[m:]]! [[mmm]]! [[i:]]! [[a:]]! [[o:]]! [[u:]]!');
  const active:number[][]=[];
  let previous=-Infinity;
  for(let i=0;i+919<data.length;i+=320) {
    const cue=read(data,sampleRate,i,i+919);
    if(!cue || cue.confidence<.8) continue;
    if(i-previous>sampleRate*.175)active.push([]);
    previous=i;
    const quieter=read(data.subarray(i,i+919).map(v=>v*.65),sampleRate,0,919);
    if(quieter)assert.equal(cue.code,quieter.code);
    active.at(-1)!.push(cue.code);
  }
  assert.equal(active.length,6);
  for(const [i,group] of active.entries()) {
    assert.ok(group.length >= (i === 0 ? 1 : 4));
    const correct=group.filter(c=>c===[1,1,3,4,5,6][i]).length;
    assert.ok(correct/group.length>.68,JSON.stringify(group));
  }
});

test('acoustic controller rejects untrusted or incomplete sample windows, silence and DC',()=>{
  const data=new Float32Array(960);
  const read=createSpectrumReader();
  assert.equal(read(data,22050,0,960),undefined);
  data.fill(.16);
  assert.equal(read(data,22050,0,960),undefined);
  for (let i=0;i<960;i++)data[i]=Math.sin(i*.07)*.3;
  for(const [rate,from,to] of [[22050,-1,960],[16000,1,400],[44100,0,960],[8000,0,960],[22050,0,961],[NaN,0,960]]) {
    assert.equal(read(data,rate,from,to),undefined);
  }
  data[481]=NaN;
  assert.equal(read(data,22050,0,960),undefined);
  assert.equal(articulateMouth({code:4,confidence:1,source:'spectrum'},0)?.opening,0);
  assert.equal(articulateMouth({code:1,confidence:.95,source:'spectrum'},.92)?.opening,0);
  assert.equal(articulateMouth({code:4,confidence:.69,source:'spectrum'},.92),undefined);
  const voice={speakerId:'anna',mouthShape:articulateMouth({code:4,confidence:.98,source:'spectrum'},.67)};
  assert.ok(voice.mouthShape && voice.mouthShape.opening>.6);
  assert.equal(automaticDialogueMouth('jo','speak','Dialog.',voice),undefined);
  assert.equal(automaticDialogueMouth('anna','speak','Phonemspur: ungültig.',voice),undefined);
});

test('no movement transfers over a speaker change, the narrator, a silent frame or an ineligible take',async()=>{
  const base=await phones('[[a:]]! [[a:]]!');
  const data=new Float32Array(base.length*3);
  for(let i=0;i<3;i++)data.set(base,i*base.length);
  const speakers=['a','narrator','b'];
  const pcm={numberOfChannels:1,sampleRate,length:data.length,getChannelData:()=>data};
  const clock={sampleRate,totalSamples:data.length,
    spans:speakers.map((speakerId,i)=>({speakerId,startSample:i*base.length,endSample:(i+1)*base.length}))};
  const timing={durationSec:data.length/sampleRate,playbackRate:1};
  const raw=new Float32Array(Math.ceil(timing.durationSec*24)).fill(.75);
  raw[2]=0;
  const track=castActorTrack(clock,timing,raw,24,['a','b'],pcm,speakers.map(speakerId=>({speakerId})))!;
  const cues=speechCues(pcm,timing,24,track,[true,true,false])!;
  assert.ok(cues.filter(v=>v?.code===4).length>=4);
  assert.equal(cues[2],undefined);
  for(let i=0;i<cues.length;i++) if(track.labels[i]!==0)assert.equal(cues[i],undefined);
  assert.equal(speechCues(pcm,timing,24,track,[false,false,false]),undefined);
  assert.equal(speechCues({...pcm,numberOfChannels:2},timing,24,track,[true]),undefined);
});
