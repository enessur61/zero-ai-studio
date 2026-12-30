import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prepareLocalStoryboardTools} from '../src/zero/intelligence/storyboardTool.ts';
import {coastalModel, COASTAL_LIGHT_CUE, hasCoastalLight, paintCoastalLight, renderCoastalField,
        wantsCoastalLight} from '../src/zero/studio/coastalLight.ts';
import {narrativeCamera3d} from '../lib/narrativeScene3d.ts';

const options={offlineOnly:true,fullClipMode:false,generateImages:false,localDialogueStage:true,
  styleSource:'unspecified',styles:[],excludedStyles:[]};
const scene={id:'a',videoPrompt:'Am Hafen ziehen Wolken auf. Sie spricht.',durationSec:20,
  characterIds:['a','b'],speechTurns:[{speakerId:'b',text:'Noch ein Schiff.'}]};
const lens=narrativeCamera3d(720,1280,[0,1.52,-4.8],[0,1.04,.15]);
function frame(seconds=3.5,mode=1,view=lens) {
  const pixels=new Uint8ClampedArray(56*95*4);
  assert.ok(renderCoastalField(pixels,56,95,720,1280,view,seconds,mode));
  return pixels;
}
test('coastal radiance only follows supported explicit descriptions in newly planned offline spatial scenes',()=>{
  const plan=prepareLocalStoryboardTools([scene],options);
  assert.equal(plan.counts['ensemble-3d'],1);
  assert.ok(hasCoastalLight(plan.scenes[0].videoPrompt));
  assert.equal(prepareLocalStoryboardTools(plan.scenes,options).scenes,plan.scenes);
  assert.ok(wantsCoastalLight('An der Küste rollen Morgenwolken auf die Insel zu.'));
  for(const prompt of ['Am Meer ohne Wolken.','Die Wolken ziehen.', 'Am Strand ist es wolkenlos.',
    'Am Strand keine Wolken.','Im Funkraum ziehen Wolken vorbei.',COASTAL_LIGHT_CUE+' Wolken am Hafen.']) {
    assert.equal(wantsCoastalLight(prompt),false);
  }
  for(const prompt of ['Himmel: Küstenlicht',COASTAL_LIGHT_CUE+' '+COASTAL_LIGHT_CUE,'Unklarer '+COASTAL_LIGHT_CUE]) {
    assert.equal(hasCoastalLight(prompt),false);
  }
  for(const tweak of [{generateImages:true},{fullClipMode:true},{offlineOnly:false,newModelDraft:true},{excludedStyles:['3d-cgi']}]) {
    assert.equal(prepareLocalStoryboardTools([scene],{...options,...tweak}).scenes[0],scene);
  }
  for(const old of [{...scene,videoUrl:'fixed'},{...scene,imageUrl:'fixed'},{...scene,videoPrompt:'Sie spricht.'}]) {
    assert.equal(hasCoastalLight(prepareLocalStoryboardTools([old],options).scenes[0].videoPrompt),false);
  }
});
test('the network colours sky and reflected water independently, is seekable and follows direction and time',()=>{
  const value=frame();
  assert.ok(value.every((v,i)=>i%4!==3||v===255));
  for (const other of [frame(14.5),frame(3.5,0),frame(3.5,2),frame(3.5,3),
    frame(3.5,1,narrativeCamera3d(720,1280,[.4,1.6,-4.3],[1.2,1.54,.15]))]) {
    for(const [a,b] of [[0,41],[53,95]]) {
      let delta=0;
      for(let i=56*4*a;i<56*4*b;i++) delta+=Math.abs(other[i]-value[i]);
      assert.ok(delta>(b-a)*56*3);
    }
  }
  assert.deepEqual(frame(),value);
  const a=coastalModel(),b=coastalModel();
  a.input[10]=1;b.input[11]=1;
  const before=a.predict().slice();
  assert.notDeepEqual(before,b.predict());
  assert.deepEqual(before,a.predict());
  assert.equal(before.length,6);
  assert.ok(before.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
});
test('invalid inputs never write an output pixel',()=>{
  const pixels=new Uint8ClampedArray(16).fill(13);
  for(const [w,h,t,mode] of [[321,2,0,1],[2,1,0,1],[2,2,NaN,0],[2,2,1,4],[2,2,1201,1],[2,2,-1,0]]) {
    assert.equal(renderCoastalField(pixels,w,h,7,9,lens,t,mode),false);
  }
  assert.equal(renderCoastalField(pixels,2,2,7,9,{...lens,focal:0},1,1),false);
  assert.ok(pixels.every(v=>v===13));
});
test('a single small lighting buffer is reused per destination and a failed draw restores the camera state',t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'document');
  t.after(()=>{if(before)Object.defineProperty(globalThis,'document',before);else Reflect.deleteProperty(globalThis,'document');});
  let created=0,depth=0,draws=0;
  const destination={save(){depth++;},restore(){depth--;},drawImage(){draws++;if(draws===2)throw Error('interrupted');}} as unknown as CanvasRenderingContext2D;
  assert.equal(paintCoastalLight(destination,720,1280,lens,1,1),false);
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement(){
    created++;
    return {getContext(){return {
      createImageData(w:number,h:number){assert.equal(w,144);assert.equal(h,256);return {data:new Uint8ClampedArray(w*h*4)};},
      putImageData(image:ImageData){assert.equal(image.data[3],255);},
    };}};
  }}});
  assert.equal(paintCoastalLight(destination,720,1280,lens,1,1),true);
  assert.throws(()=>paintCoastalLight(destination,720,1280,lens,1,1),/interrupted/);
  assert.equal(created,1);
  assert.equal(depth,0);
});
