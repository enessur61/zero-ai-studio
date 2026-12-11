import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import { routeSceneStillTool } from '../src/zero/intelligence/sceneStillTool.ts';
import { createSceneStillFinisher, loadFinishedSceneStill, releaseSceneStill } from '../lib/sceneStillFinishing.ts';

test('executive chooses archive then missing-work dispatch, accepts each before advancing, no cross-slot archive reuse',async()=>{
  const events=[];
  const result=await executeOrderedMediaWork(['a','b','c'],{
    key:()=> 'equivalent',
    resolveExisting:async item=>{events.push('archive:'+item);return item==='a'?{result:'saved-a'}:undefined},
    beforeRequest:item=>{events.push('gate:'+item);return true},
    execute:async item=>{events.push('dispatch:'+item);return 'new-'+item},
    accept:async(item,r,reused)=>{events.push('accept:'+item+':'+r+':'+reused)},
    onFailure:()=>assert.fail('provider failure'),
  });
  assert.deepEqual(result,{requested:1,accepted:3,reused:2,stopped:false});
  assert.deepEqual(events,['archive:a','accept:a:saved-a:true','archive:b','gate:b','dispatch:b','accept:b:new-b:false','accept:c:new-b:true']);
});
test('archive ambiguity, cancellation and acceptance failure are terminal, never provider retries',async()=>{
  for(const kind of ['read','accept','abort']){
    const c=new AbortController();let requests=0,reads=0,accepts=0;
    await assert.rejects(executeOrderedMediaWork(['a','b'],{
      check:()=>c.signal.throwIfAborted(),
      resolveExisting:async()=>{reads++;if(kind==='read')throw Error('archive conflict');if(kind==='abort')c.abort();return {result:'known'}},
      execute:async()=>{requests++;return 'new'},
      accept:()=>{accepts++;throw Error('checkpoint')},
      onFailure:()=>assert.fail('not a provider failure'),
    }),kind==='abort'?{name:'AbortError'}:/archive conflict|checkpoint/);
    assert.equal(requests,0);assert.equal(reads,1);assert.equal(accepts,kind==='accept'?1:0);
  }
});
test('legacy quota stop remains closed to later archive reads and dispatch, only explicit fresh cache reuse survives',async()=>{
  const reads=[],requests=[],accepted=[];
  const r=await executeOrderedMediaWork(['a','b','a','c'],{
    key:x=>x,resolveExisting:async x=>{reads.push(x);return undefined},
    execute:async x=>{requests.push(x);if(x==='b')throw Error('quota');return x},
    accept:(x,v,reused)=>accepted.push([x,v,reused]),onFailure:()=>true,
  });
  assert.deepEqual(r,{requested:2,accepted:2,reused:1,stopped:true});
  assert.deepEqual(reads,['a','b']);assert.deepEqual(requests,['a','b']);assert.deepEqual(accepted,[['a','a',false],['a','a',true]]);
});
const scene={imageUrl:'/saved/still',videoPrompt:'Ruhige Kamera. Farbkorrektur: technisch.'};
test('tool router requires unique explicit grade on local still, never overrides clip or artistic look',()=>{
  assert.equal(routeSceneStillTool(scene,false),'technical-grade');
  for(const s of [{...scene,videoUrl:'/saved/video'},{...scene,imageUrl:undefined},...['Keine Farbkorrektur: technisch.','Farbkorrektur: technisch und wärmer.','Farbkorrektur: technisch. Farbkorrektur: original.','Farblook: düster. Farbkorrektur: technisch.','Farbkorrektur: technisch; '+ 'a'.repeat(8192)].map(videoPrompt=>({...scene,videoPrompt}))])assert.equal(routeSceneStillTool(s,false),'original');
  assert.equal(routeSceneStillTool(scene,true),'original');
});
function fixture(w=64,h=64){
  const image={src:'/saved/still',width:w,height:h,naturalWidth:w,naturalHeight:h};
  const data=new Uint8ClampedArray(w*h*4).fill(100);for(let i=3;i<data.length;i+=4)data[i]=255;
  const original=data.slice();const events=[];
  const canvas={width:0,height:0,getContext:()=>({drawImage:(img,x,y,W,H)=>{assert.equal(img,image);assert.deepEqual([x,y,W,H],[0,0,w,h]);events.push('draw')},getImageData:()=>({data:data.slice()}),putImageData:({data:edited})=>{assert.equal(edited[0],110);events.push('put')}})};
  let creates=0;
  return{image,canvas,events,original,data,create:()=>{creates++;return canvas},creates:()=>creates};
}
const grade=(data,w,h)=>{assert.equal(data.length,w*h*4);data[0]+=10;return true};
test('real byte-array local finishing returns one same-size canvas and releases source only after success',async()=>{
  const f=fixture(),statuses=[];let loads=0,grades=0;
  const finisher=createSceneStillFinisher((...args)=>{grades++;return grade(...args)},f.create);
  const media=await loadFinishedSceneStill(scene,false,async()=>{loads++;return f.image},finisher,new AbortController().signal,s=>statuses.push(s));
  assert.equal(media,f.canvas);assert.equal(f.image.src,'');assert.equal(media.width,64);assert.equal(media.height,64);assert.deepEqual(f.data,f.original);
  assert.equal(loads,1);assert.equal(grades,1);assert.equal(f.creates(),1);assert.deepEqual(f.events,['draw','put']);assert.deepEqual(statuses,['graded']);
  releaseSceneStill(media);assert.equal(media.width,0);assert.equal(media.height,0);
});
test('strict and original paths skip grade and Canvas; no-op or read error preserves original and frees scratch',async()=>{
  for(const mode of ['strict','original','unchanged','error']){
    const f=fixture(),statuses=[];
    const finisher=createSceneStillFinisher(()=>{if(mode==='error')throw Error('read');if(mode==='unchanged')return false;assert.fail('unexpected grade')},f.create);
    const media=await loadFinishedSceneStill(mode==='original'?{...scene,videoPrompt:''}:scene,mode==='strict',async()=>f.image,finisher,new AbortController().signal,s=>statuses.push(s));
    assert.equal(media,f.image);assert.equal(f.image.src,'/saved/still');assert.equal(f.canvas.width,0);assert.equal(f.canvas.height,0);assert.equal(f.creates(),mode==='strict'||mode==='original'?0:1);
    assert.deepEqual(statuses,[mode==='strict'||mode==='original'?'original':mode==='error'?'unavailable':'unchanged']);
  }
});
test('abort during load/grade/status releases all owned media and never returns stale result',async()=>{
  for(const phase of ['load','grade','status']){
    const f=fixture(),c=new AbortController();
    const finisher=createSceneStillFinisher((...args)=>{if(phase==='grade')c.abort();return grade(...args)},f.create);
    await assert.rejects(loadFinishedSceneStill(scene,false,async()=>{if(phase==='load')c.abort();return f.image},finisher,c.signal,()=>{if(phase==='status')c.abort()}),{name:'AbortError'});
    assert.equal(f.image.src,'');assert.equal(f.canvas.width,0);assert.equal(f.canvas.height,0);
  }
});
test('per-scene and per-export work limits are enforced without scaling or allocating on skipped images',()=>{
  const f=fixture();let calls=0;
  const finisher=createSceneStillFinisher(()=>{calls++;return false},f.create);
  for(let i=0;i<8;i++)assert.equal(finisher(scene,f.image,false).status,'unchanged');
  assert.equal(finisher(scene,f.image,false).status,'budget');assert.equal(calls,8);assert.equal(f.creates(),8);
  const huge={...f.image,width:2048,height:2048,naturalWidth:2048,naturalHeight:2048};
  assert.equal(createSceneStillFinisher(()=>assert.fail(),()=>assert.fail())(scene,huge,false).status,'budget');
  const large=fixture(1024,2048),gradeLarge=createSceneStillFinisher(()=>false,large.create);
  for(let i=0;i<3;i++)assert.equal(gradeLarge(scene,large.image,false).status,'unchanged');
  assert.equal(gradeLarge(scene,large.image,false).status,'budget');assert.equal(large.creates(),3);
});
