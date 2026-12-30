import test from 'node:test';
import assert from 'node:assert/strict';
import {captionChanges,inspectCaptionKeys,protectCaptionChange} from '../src/zero/studio/captionChanges.ts';
import {readStudioSrt,inspectStudioSrt,videoSubtitlesToSrt} from '../lib/videoSubtitles.ts';

const srt=videoSubtitlesToSrt([[
  {startFrame:0,endFrame:12,text:'Guten Abend.'},
  {startFrame:12,endFrame:29,text:'Hörst du mich?'},
  {startFrame:32,endFrame:48,text:'Ja, ich bin da.'},
  {startFrame:464,endFrame:480,text:'Bis gleich.'},
]],24);
const plan=captionChanges(srt,20)!;
const signal=new AbortController().signal;
test('Studio subtitle times round-trip exactly at 24 fps and adjacent changes are counted once',()=>{
  const text=srt.replaceAll('\n','\r\n')+'\r\n';
  assert.deepEqual(inspectStudioSrt(text),{cues:4,endMs:20000});
  assert.deepEqual(readStudioSrt(text)[1],{startMs:500,endMs:1208,text:'Hörst du mich?'});
  assert.deepEqual(captionChanges(text,20),plan);
  assert.deepEqual([...plan.edges],[0,12,29,32,48,464]);
  assert.deepEqual(plan.frames,[0,11,12,28,29,31,32,47,48,463,464,479]);
  assert.equal(plan.cues.at(-1)?.end,480);
  const hits:number[]=[];
  for(const time of [0,.5,1.208333,1.21,1.5,2,20,NaN,Infinity,-1,-.00001]){
    protectCaptionChange({timestamp:time,setEncodeOptions(v){assert.deepEqual(v,{keyFrame:true});hits.push(time);}},plan);
  }
  assert.deepEqual(hits,[0,.5,1.208333,2]);
});
test('ignore malformed, off-frame, out-of-bounds and excessively dense legacy schedules',()=>{
  for(const t of [undefined,'',srt.replace('1,208','1,207'),srt.replace('20,000','21,000'),
    srt.replace('20,000','19,001'),srt.replace('Guten Abend.','\u0000'),srt.repeat(6000),
    srt.replace('Hörst du mich?',''),srt.replace('2\n00','5\n00')]) {
    assert.equal(captionChanges(t,20),undefined);
  }
  for(const n of [19,120.1,NaN,Infinity,121])assert.equal(captionChanges(srt,n),undefined);
  for(const length of [7,41,97]) {
    const dense=videoSubtitlesToSrt([Array.from({length},(_,i)=>({startFrame:i*2,endFrame:i*2+1,text:'A'}))],24);
    assert.equal(captionChanges(dense,20),undefined);
  }
});
function rows(){
  const output=Array.from({length:480},(_,i)=>({timestamp:i/24,duration:1/24,type:plan.edges.has(i)?'key':'delta'}));
  [output[31],output[32]]=[output[32],output[31]];
  return output;
}
async function* emit(r:ReturnType<typeof rows>){yield* r;}
test('confirm actual key packets in presentation time and report ignored encoder requests',async()=>{
  const r=rows();
  assert.deepEqual(await inspectCaptionKeys(emit(r),plan,20,signal),{cues:4,expected:6,verified:6});
  r[12].type='delta';
  assert.deepEqual(await inspectCaptionKeys(emit(r),plan,20,signal),{cues:4,expected:6,verified:5});
});
test('repeated or missing frame, drift, damaged timing and cancellation cannot produce a positive result',async()=>{
  for(const update of [(r:ReturnType<typeof rows>)=>r.pop(),r=>r.push(r[0]),r=>r[9].timestamp=0,
    r=>r[18].timestamp=NaN,r=>r[10].timestamp+=.01,r=>r[2].duration=NaN,r=>r[2].duration+=.005]){
    const r=rows();update(r);await assert.rejects(inspectCaptionKeys(emit(r),plan,20,signal),/Bildzeiten/);
  }
  const controller=new AbortController();
  async function* cancelled(){yield rows()[0];controller.abort();yield rows()[1];}
  await assert.rejects(inspectCaptionKeys(cancelled(),plan,20,controller.signal),{name:'AbortError'});
});
