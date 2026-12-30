import assert from 'node:assert/strict';
import test from 'node:test';
import {compareStagePictures,checkStageAssignment,sampleCastFrames,type CastTarget} from '../src/zero/studio/dialogueContinuity.ts';
import {LIP_WIDTH as w,LIP_HEIGHT as h} from '../src/zero/studio/dialoguePixels.ts';
import type {FilmScene} from '../src/types/zero.ts';
import {showingHarborResponse} from '../src/zero/studio/signalRoom.ts';

function picture(head:number[],jacket:number[],other=20) {
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const c=y>=150&&y<230&&x>=125&&x<235?head
      :y>=302&&y<354&&x>=95&&x<275?jacket:[other,other,other];
    const i=4*(y*w+x);
    data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2];data[i+3]=255;
  }
  return data;
}
const a=[80,51,26],b=[181,116,76],red=[160,65,41],green=[60,157,94];
const one=picture(a,red),two=picture(b,green);
test('head and coat are separate votes and only agree on a distinct cast member',()=>{
  const noisy=picture(a.map(x=>x+5),red.map(x=>x-3));
  assert.equal(compareStagePictures(noisy,one,two).verdict,'expected');
  assert.equal(compareStagePictures(noisy,two,one).verdict,'partner');
  assert.equal(compareStagePictures(two,one,two).verdict,'partner');
  const conflict=compareStagePictures(picture(a,green),one,two);
  assert.deepEqual([conflict.head.vote,conflict.costume.vote,conflict.verdict],['expected','partner','unclear']);
});
test('identical rigs, weak contrast, wrong framing and absence of either feature stay inconclusive',()=>{
  for(const candidate of [one.slice(0,20),new Uint8Array(one.length),picture([3,5,8],[0,0,0]),picture(a,[14,20,20])])
    assert.equal(compareStagePictures(candidate,one,two).verdict,'unclear');
  for(const rival of [one,picture(a,green),picture(b,red),picture(a.map(x=>x+13),green)])
    assert.equal(compareStagePictures(one,one,rival).verdict,'unclear');
  const damaged=one.slice();
  damaged[(168*w+145)*4+3]=0;
  assert.equal(compareStagePictures(damaged,one,two).verdict,'unclear');
});
test('mouth motion and subtitle content cannot act as role markers',()=>{
  const changed=one.slice();
  changed.fill(0,w*245*4,w*299*4);
  changed.fill(255,w*354*4);
  const x=compareStagePictures(changed,one,two);
  assert.equal(x.verdict,'expected');
  assert.equal(x.head.expected+x.costume.expected,0);
});
const target:CastTarget={scene:1,line:1,frame:35,local:35,side:0,progress:.4};
test('a shared harbour shot requires two head and two costume matches',()=>{
  assert.deepEqual([undefined,-.13,-.12,0,3.24,3.25,NaN].map(showingHarborResponse),[false,false,true,true,true,false,false]);
  function pair(swapLeft=false,swapRight=false){
    const data=one.slice();
    for(let y=209;y<352;y++)for(let x=14;x<346;x++){
      const flip=x<180 ? swapLeft: !swapRight;
      data.set(y<275?flip?b:a:flip?green:red,(y*w+x)*4);
    }
    return data;
  }
  const original=pair(),reversed=pair(true,true);
  assert.equal(compareStagePictures(original,original,reversed,true).verdict,'expected');
  assert.equal(compareStagePictures(reversed,original,reversed,true).verdict,'partner');
  for(const changed of [pair(true,false),pair(false,true)])
    assert.equal(compareStagePictures(changed,original,reversed,true).verdict,'unclear');
});
test('comparison work is bounded and does not change order or duplicate samples',()=>{
  const full=Array.from({length:200},(_,i)=>({...target,frame:i}));
  const chosen=sampleCastFrames(full);
  assert.equal(chosen.length,24);
  assert.ok(chosen[0].frame<6&&chosen.at(-1)!.frame>194);
  assert.ok(chosen.slice(1).every((p,i)=>chosen[i].frame<p.frame));
  assert.deepEqual(sampleCastFrames([target]),[target]);
  assert.deepEqual(sampleCastFrames([]),[]);
});
test('unverified pair, third speaker, invalid clock and non-3D scene do not draw',()=>{
  const ctx={canvas:{width:w,height:h}} as CanvasRenderingContext2D;
  const scene={videoPrompt:'Zwei sprechen. Renderstil: Raum 3D.',characterIds:['one','two'],durationSec:20,
    speechTurns:[{speakerId:'one',text:'Hi.'}]} as FilmScene;
  for(const change of [{videoPrompt:''},{characterIds:['one']},{characterIds:['one','one']},{characterIds:['one','narrator']},
    {characterIds:['a','b']},{speechTurns:[]}])
    assert.equal(checkStageAssignment(ctx,one,{...scene,...change},target),undefined);
  for(const change of [{side:1 as const},{line:0},{progress:NaN},{local:-1},{local:480}])
    assert.equal(checkStageAssignment(ctx,one,scene,{...target,...change}),undefined);
});
