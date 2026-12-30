import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewFrameNumbers,frameReader,collectReviewFrames,reviewCaption} from '../src/zero/studio/dialogueFrames.ts';

const f=24;
const crop=(id:number)=>'data:image/png;base64,'+String(id);
const decoded=(n:number)=>({timestamp:n/f,duration:1/f,canvas:n});
const expected=[144,145,146,147,148];
async function* stream<T>(items:T[]) { for(const item of items)yield item; }

test('review stays in the 24 fps movie and labels only the measured frame',()=>{
  assert.deepEqual(reviewFrameNumbers(146,1920),expected);
  assert.deepEqual(reviewFrameNumbers(0,480),[0,1,2]);
  assert.deepEqual(reviewFrameNumbers(1919,1920),[1917,1918,1919]);
  assert.deepEqual(reviewFrameNumbers(1,2880),[0,1,2,3]);
  for(const [frame,total] of [[-1,480],[.1,480],[480,480],[0,481],[0,479],[4,2904],[NaN,1920],[0,Infinity]])
    assert.throws(()=>reviewFrameNumbers(frame,total));
  assert.equal(reviewCaption(146,146),'Bild 147 · 6,083 s · Messbild');
  assert.match(reviewCaption(147,146),/1 Bild danach$/);
  assert.match(reviewCaption(144,146),/2 Bilder davor$/);
});

test('each reusable decoder buffer is captured before it can change',async()=>{
  const canvas={n:0};
  async function* read(){
    for(const frame of expected){
      canvas.n=frame;yield {...decoded(frame),canvas};
    }
    canvas.n=999;
  }
  const actual=await collectReviewFrames(146,1920,read(),c=>crop(c.n),new AbortController().signal);
  assert.deepEqual(actual,expected.map(frame=>({frame,picture:crop(frame)})));
  assert.equal(canvas.n,999);
});

test('truncated, retimed, missing, duplicate and reordered neighbours must never look like the requested strip',async()=>{
  const s=new AbortController().signal;
  const good=expected.map(decoded);
  for(const row of [null,decoded(145),decoded(147),{...decoded(146),timestamp:NaN},
    {...decoded(146),timestamp:146/f+.002},{...decoded(146),duration:.05},{...decoded(146),duration:Infinity}]){
    const changed=[...good.slice(0,2),row,...good.slice(3)];
    await assert.rejects(collectReviewFrames(146,1920,stream(changed),crop,s));
  }
  await assert.rejects(collectReviewFrames(146,1920,stream(good.slice(0,-1)),crop,s));
  await assert.rejects(collectReviewFrames(146,1920,stream([...good,decoded(149)]),crop,s));
  await assert.rejects(collectReviewFrames(146,1920,stream(good),()=>'data:,',s));
  await assert.rejects(collectReviewFrames(146,1920,stream(good),()=>crop(0)+'x'.repeat(2*1024*1024),s));
});

test('late cancellation clears the entire strip, including after the final capture',async()=>{
  for(const at of [144,146,148]){
    const ac=new AbortController();
    const seen:number[]=[];
    const result=collectReviewFrames(146,1920,stream(expected.map(decoded)),n=>{
      seen.push(n);if(n===at)ac.abort();return crop(n);
    },ac.signal);
    await assert.rejects(result,{name:'AbortError'});
    assert.equal(seen.at(-1),at);
  }
  const ac=new AbortController();
  ac.abort();
  let invoked=false;
  await assert.rejects(collectReviewFrames(146,1920,stream(expected.map(decoded)),n=>{
    invoked=true;return crop(n);
  },ac.signal),{name:'AbortError'});
  assert.equal(invoked,false);
});

test('the reader is bound to the reviewed film and the set of inconclusive frames at creation',async()=>{
  const targets=[146];
  const read=frameReader(new Blob(['mp4'],{type:'video/mp4'}),1920,targets);
  targets.push(147);
  const ac=new AbortController();
  await assert.rejects(read(147,ac.signal),/Einzelbilder/);
  await assert.rejects(frameReader(new Blob([],{type:'video/mp4'}),1920,[146])(146,ac.signal),/Einzelbilder/);
  await assert.rejects(frameReader(new Blob(['mp4'],{type:'video/webm'}),1920,[146])(146,ac.signal),/Einzelbilder/);
  ac.abort();
  await assert.rejects(read(146,ac.signal),{name:'AbortError'});
});
