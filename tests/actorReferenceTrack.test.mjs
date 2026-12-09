import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mixedVisibleActor,actorReferenceRanges,writeActorReferenceTrack} from '../lib/actorReferenceTrack.ts';
import {castMixSpans,castAudioDigest,verifyCastTimeline} from '../lib/castTimeline.mjs';
const rate=8000;
const turns=[{speakerId:'mara',text:'Wo bist du?'},{speakerId:'elias',text:'Hier.'},{speakerId:'narrator',text:'Sie wartete.'},{speakerId:'elias',text:'Warte.'}];
const scene={characterIds:['elias'],speechTurns:turns};
function fixture(){
 const spans=castMixSpans(turns,[4000,4000,4000,4000],[0,800,400,800]);
 const pcm=new Float32Array(spans.at(-1).endSample);
 for(const [i,s] of spans.entries())for(let j=s.startSample;j<s.endSample;j++)pcm[j]=.18*Math.sin(j*(.09+i*.07));
 return {pcm,spans};
}
function wav(pcm){const b=Buffer.alloc(44+pcm.length*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(pcm.length*2,40);for(let i=0;i<pcm.length;i++)b.writeInt16LE(Math.trunc(pcm[i]*(pcm[i]<0?32768:32767)),44+2*i);return b;}
test('one visible speaker with multiple off-screen speakers, including no narrator, is eligible',()=>{
 assert.equal(mixedVisibleActor(scene),'elias');
 assert.equal(mixedVisibleActor({...scene,speechTurns:turns.filter(t=>t.speakerId!=='narrator')}),'elias');
 assert.equal(mixedVisibleActor({...scene,speechTurns:turns.filter(t=>t.speakerId!=='mara')}),'elias');
 for(const bad of [{...scene,characterIds:['elias','mara']},{...scene,characterIds:['narrator']},{...scene,characterIds:[]},{...scene,speechTurns:turns.filter(t=>t.speakerId==='elias')},{...scene,speechTurns:turns.filter(t=>t.speakerId!=='elias')},{...scene,speechTurns:[...turns,{speakerId:'bad id',text:'Hi'}]},{...scene,speechTurns:[...turns,{speakerId:'other',text:' '}]},{...scene,speechTurns:Array(13).fill(turns[0])}])assert.equal(mixedVisibleActor(bad),undefined);
});
test('hash-verified four-turn real sample clock: exact PCM16 mask preserves actor and silences other roles, gaps and padding',async()=>{
 const {pcm,spans}=fixture();const source=wav(pcm);for(let i=0;i<pcm.length;i++)pcm[i]=source.readInt16LE(44+2*i)/32768;
 const url='data:audio/wav;base64,'+source.toString('base64');
 const timeline=await verifyCastTimeline({version:1,sampleRate:rate,totalSamples:pcm.length,spans,audioDigest:await castAudioDigest(url)},turns,url,{sampleRate:rate,numberOfChannels:1,duration:pcm.length/rate});
 assert.ok(timeline);const before=pcm.slice();const ranges=actorReferenceRanges('elias',timeline.spans,pcm,rate,0,pcm.length);
 const target=new Float32Array(24000).fill(.8);writeActorReferenceTrack(pcm,target,0,ranges,1);
 const bytes=wav(target);for(let i=0;i<target.length;i++){
  const expected=ranges.some(r=>i>=r.start&&i<r.end)?before[i]:0;
  assert.equal(target[i],expected);assert.equal(bytes.readInt16LE(44+i*2),Math.trunc(expected*(expected<0?32768:32767)));
 }
 assert.deepEqual(pcm,before);assert.equal(ranges.length,2);
});
test('leading trim preserves absolute dialogue offsets and gain, no source modification',()=>{
 const {pcm,spans}=fixture(),before=pcm.slice(),start=800;
 const ranges=actorReferenceRanges('elias',spans,pcm,rate,start,pcm.length-start),target=new Float32Array(pcm.length-start+400);
 writeActorReferenceTrack(pcm,target,start,ranges,.5);
 for(let i=0;i<target.length;i++){const j=i+start;assert.equal(target[i],ranges.some(r=>j>=r.start&&j<r.end)?Math.fround(pcm[j]*.5):0);}
 assert.deepEqual(pcm,before);
});
test('invalid clock, silent visible take, or clipped-away visible reply blocks animation',()=>{
 const {pcm,spans}=fixture();assert.throws(()=>actorReferenceRanges('elias',[spans[1],spans[0]],pcm,rate,0,pcm.length),/Sampletakt/);
 assert.throws(()=>actorReferenceRanges('elias',spans,pcm,rate,0,spans[2].endSample),/Schauspieler-Take/);
 pcm.fill(0,spans[3].startSample,spans[3].endSample);assert.throws(()=>actorReferenceRanges('elias',spans,pcm,rate,0,pcm.length),/Schauspieler-Take/);
});
test('invalid output or abort never mutates source; ranges must fit before writing',()=>{
 const {pcm,spans}=fixture(),before=pcm.slice(),ranges=actorReferenceRanges('elias',spans,pcm,rate,0,pcm.length),tiny=new Float32Array(10).fill(.4),tinyBefore=tiny.slice();
 assert.throws(()=>writeActorReferenceTrack(pcm,tiny,0,ranges,1),/Ausgabepuffer/);assert.deepEqual(tiny,tinyBefore);
 assert.throws(()=>writeActorReferenceTrack(pcm,pcm.subarray(0),0,ranges,1),/Ausgabepuffer/);
 assert.throws(()=>writeActorReferenceTrack(pcm,new Float32Array(pcm.length),0,ranges,1,AbortSignal.abort()),{name:'AbortError'});assert.deepEqual(pcm,before);
});

test('malformed runtime cast arrays never select an actor or throw a generic array-method error', () => {
 for (const bad of [{...scene,characterIds:'a',speechTurns:[{speakerId:'a',text:'Hi'},{speakerId:'other',text:'Bye'}]},{...scene,characterIds:{0:'elias',length:1}},{...scene,speechTurns:'bad'},{...scene,speechTurns:{0:turns[0],length:1}}]) {
  assert.equal(mixedVisibleActor(bad),undefined);
 }
});

test('a missing turn between visible and off-screen speakers cannot establish a mixed actor route', () => {
 const incomplete = [turns[0],,turns[1]];
 assert.equal(mixedVisibleActor({...scene,speechTurns:incomplete}),undefined);
});
