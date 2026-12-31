import test from 'node:test';
import { MAX_VIDEO_EXPORT_BYTES } from '../lib/videoValidation.ts';
import assert from 'node:assert/strict';
import {captionChanges} from '../src/zero/studio/captionChanges.ts';
import {compareCaptionImages,inspectCaptionCopy,stripWidth as width,stripHeight as height} from '../src/zero/studio/compareCaptions.ts';
import {videoSubtitlesToSrt} from '../lib/videoSubtitles.ts';

const srt=videoSubtitlesToSrt([[
  {startFrame:0,endFrame:12,text:'Erster Satz.'},
  {startFrame:13,endFrame:24,text:'Zweiter Satz.'},
]],24);
const changes=captionChanges(srt,20)!;
function paint(x:number,bg=19){
  const result=new Uint8Array(width*height).fill(bg);
  for(let i=height-26;i<height-10;i++){
    for(let n=x;n<x+38;n+=8)result.fill(229,i*width+n,i*width+n+4);
  }
  return result;
}
const a=paint(22),b=paint(110),blank=new Uint8Array(width*height).fill(108);
const source=new Map([[0,a],[11,a],[12,blank],[13,b],[23,b],[24,blank]]);
const actions=(copy:Map<number,Uint8Array>)=>compareCaptionImages(changes,source,copy).images.map(v=>v.decision);
test('compare one-frame pauses, adjacent steps and frame zero with a tolerated level change',()=>{
  const copy=new Map(source);
  copy.set(11,paint(22,39));
  assert.deepEqual(actions(copy),Array(6).fill('match'));
  const r=compareCaptionImages(changes,source,copy);
  assert.equal(r.count,2);
  assert.deepEqual(r.images.map(x=>x.frame),[0,11,12,13,23,24]);
  assert.equal(r.images[2].active,false);
});
test('retained, premature, blurred, wrong and absent text are never confirmed',()=>{
  for(const adjacent of [a,b]){
    const next=new Map(source).set(12,adjacent);
    assert.equal(actions(next)[2],'retained');
    assert.equal(compareCaptionImages(changes,source,next).images[2].cue,adjacent===a?1:2);
  }
  const next=new Map(source).set(0,b).set(11,blank).set(13,paint(110,90)).set(24,b);
  assert.deepEqual(actions(next),['different','different','match','unclear','match','retained']);
  assert.equal(actions(new Map(source).set(11,new Uint8Array(width*height)))[1],'different');
});
test('indeterminate source strips abstain, missing or truncated frames stop the review',()=>{
  const noText=new Map(source).set(11,blank);
  assert.equal(compareCaptionImages(changes,noText,noText).images[1].decision,'unclear');
  assert.equal(compareCaptionImages(changes,noText,noText).images[2].decision,'unclear');
  const absent=new Map(source);absent.delete(12);
  for(const damaged of [absent,new Map(source).set(24,new Uint8Array(4))]){
    assert.throws(()=>compareCaptionImages(changes,damaged,source));
    assert.throws(()=>compareCaptionImages(changes,source,damaged));
  }
});
test('reject the same file, ineligible copies, malformed times and cancellation before decoding',async()=>{
  const a=new Blob(['master'],{type:'video/mp4'}),b=new Blob(['copy'],{type:'video/mp4'});
  const ac=new AbortController();
  const oversize=new Blob(['oversize'],{type:b.type});
  Object.defineProperty(oversize,'size',{value:MAX_VIDEO_EXPORT_BYTES+1});
  for(const blob of [a,new Blob(),new Blob(['demo'],{type:'video/webm'}),oversize]){
    await assert.rejects(inspectCaptionCopy(a,blob,srt,20,ac.signal),/Bildprobe/);
  }
  await assert.rejects(inspectCaptionCopy(a,b,'bad',20,ac.signal),/Bildprobe/);
  ac.abort();
  await assert.rejects(inspectCaptionCopy(a,b,srt,20,ac.signal),{name:'AbortError'});
});
