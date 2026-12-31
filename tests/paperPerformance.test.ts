import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  animeSounds,correctMouth,expressions,frameCount,initialAnime,lips,mouthGuide,readSettings,shots,
} from '../src/zero/studio/paperPerformance.ts';
import {writeTake,localRecording,readTake} from '../src/zero/studio/paperTake.ts';
import {buildTake,drawTake,pictureKey,voiceGuide} from '../src/zero/studio/paperScene.ts';
import {fps} from '../src/zero/studio/celAnimation.ts';
import {rate} from '../src/zero/studio/celCutAudio.ts';
import {soundTimeline} from '../src/zero/studio/celFoley.ts';
import {direct} from '../src/zero/studio/paper/acting.mjs';
import {footprints} from '../src/zero/studio/paper/spray.mjs';
import {lens} from '../src/zero/studio/paper/canal.mjs';
import {clock,land,up,Y,speed,mod,g,h0,stage,shift,width,travel,boatSpeed,time} from '../src/zero/studio/paper/motion.mjs';

const settings=initialAnime;
const signal=new AbortController().signal;
const file=(value:unknown)=>new File([JSON.stringify(value)],'Szene.json');
const run=readSettings({...settings,shot:'run'});
const leap=readSettings({...settings,shot:'leap'});
const wave=new Uint8Array(8034);
wave.set([82,73,70,70]);wave.set([87,65,86,69],8);
const input=new File([wave],'My phone.wav');
const guide=(frames:number,left:Float32Array,right?:Float32Array)=>mouthGuide({
  length:left.length,numberOfChannels:right?2:1,sampleRate:rate,getChannelData:n=>n?right!:left,
},frames);

test('the supported settings are bounded, portable data and reject unrelated fields',()=>{
  assert.equal(fps,24);
  for(const shot of Object.keys(shots))for(const seconds of [1,2,3,4,5,6]){
    const s=readSettings({...settings,shot,seconds});
    assert.equal(frameCount(s),shot==='face'?24*seconds:shot==='run'?60:84);
    assert.deepEqual(readSettings(JSON.parse(JSON.stringify(s))),s);
  }
  for(const update of [{shot:'toString'},{camera:'constructor'},{light:[]},{coat:1},{expression:'other'},{hair:null},
      {wind:0},{paper:0},{hd:1},{sound:null},{seconds:.5},{seconds:7},{seconds:NaN},{URL:'remote'},{tweaks:new Array(1)},
      {tweaks:[{frame:0,pose:'x'}]},{tweaks:[{frame:45,pose:'round',unknown:''}]},
      {tweaks:[{frame:0,pose:'wide'},{frame:0,pose:'wide'}]}]){
    assert.throws(()=>readSettings({...settings,...update}));
  }
  for(const invalid of [null,[],{},1,'x'])assert.throws(()=>readSettings(invalid));
});

test('facial acting is independent of dialogue and the shot clock follows the selected length',()=>{
  for(const seconds of [1,2,3,4,5,6]){
    const count=fps*seconds;
    const outcomes=new Set();
    for(const expression of Object.keys(expressions)){
      const s=readSettings({...settings,seconds,expression});
      for(let n=0;n<count;n++){
        const a=direct(n,count,s,{width:1,opening:0});
        const b=direct(n,count,s,{width:.6,opening:.96});
        assert.ok(a.gaze>=0&&a.gaze<=1&&a.blink>=0&&a.blink<=1&&a.focus>=0&&a.focus<=1);
        assert.equal(a.mouth,0);assert.equal(b.mouth,.96);assert.equal(b.lipWidth,.6);
        assert.equal(a.gaze,b.gaze);assert.equal(a.blink,b.blink);assert.ok(b.dy<a.dy);
        assert.ok(Math.abs(a.f-143*n/(count-1))<1e-10);
        if(n===count-1)outcomes.add(JSON.stringify([b.dx,b.dy,b.tilt,b.smile]));
      }
    }
    assert.equal(outcomes.size,4);
    for(const camera of ['locked','retreat','push','follow']){
      const s=readSettings({...settings,seconds,camera,paper:false});
      const a=direct(0,count,s),b=direct(count-1,count,s);
      assert.equal(a.windowClock,154);assert.equal(b.windowClock,154);
      assert.equal(a.dolly===b.dolly,camera==='locked');
      assert.equal(a.truck!==b.truck,camera==='follow');
      assert.equal(a.dolly>b.dolly,camera==='retreat');
    }
  }
});

test('wind and paper follow the selected action while contacts stay on exact frames',()=>{
  for(let seconds=1;seconds<=6;seconds++){
    const s={...settings,seconds};
    const effects=animeSounds(s);
    assert.deepEqual(effects.filter(k=>k.kind==='switch').map(k=>k.frame),
      [45,55,65,75].map(f=>Math.round(f*(frameCount(s)-1)/143)));
    assert.ok(!animeSounds({...s,paper:false}).some(e=>e.kind==='paper'||e.kind==='switch'));
    assert.equal(animeSounds({...s,sound:false}).length,0);
    assert.ok(animeSounds({...s,wind:.35})[1].level<animeSounds({...s,wind:1.55})[1].level);
  }
  const sounds=[run,leap].flatMap((shot,i)=>animeSounds(shot).filter(e=>e.kind==='step'||e.kind==='land')
    .map(e=>e.frame-(i?8:68)));
  assert.deepEqual(sounds,footprints.filter(e=>e.f>=-68&&[1,2,3].includes(e.tag)).map(e=>e.f));
  assert.equal(animeSounds(leap).find(e=>e.kind==='land')?.frame,land+8);
  assert.equal(soundTimeline([run,leap].map(s=>({frames:frameCount(s),sounds:animeSounds(s)}))).length,38);
});

test('a different palette keeps flight, grips, limb lengths and foot contacts locked across cuts',()=>{
  function close(a:number,b=0){assert.ok(Math.abs(a-b)<1e-8);}
  let n=0;
  for(let f=-68;f<=75;f+=.125){
    n++;
    const a=stage(f),c=lens(a);
    close(a.phase,clock(f));close(a.boat,travel+boatSpeed*(a.phase-time*fps));
    if(f>=0&&f<=land){
      const seconds=a.phase/fps;
      close(a.y,h0-up*seconds+.5*g*seconds**2);
      close(a.x,-speed*a.phase);
    }
    if(f>=-44)for(const p of [a.head,a.crane]){
      const [x,y]=c.world(p);
      assert.ok(x>=0&&x<=1600&&y>=0&&y<=900);
    }
    for(const leg of a.legs){
      close(width(leg.a,leg.b),171);close(width(leg.b,leg.c),173);close(leg.miss);
      const phase=mod(f+4+leg.side*7,14);
      if(f<=0&&phase<=4)close(width(leg.sole,[-speed*(f-phase)-174,0]));
      if(f>=land+(leg.side?0:5))close(width(leg.sole,[a.boat+(leg.side?-206:101),Y]));
    }
    for(const arm of a.arms){
      close(width(arm.a,arm.b),126);close(width(arm.b,arm.c),116);close(arm.miss);
      assert.equal(arm.grab,arm.side?f>=36:f<=-34||f>=31);
      if(arm.grab)close(width(arm.palm,shift(a.handle,arm.side?31:-10,arm.side?0:3)));
    }
  }
  assert.equal(n,1145);
});

test('silent frames stay closed and opposite-polarity or panned speech still animates',()=>{
  const n=48,stride=rate/fps;
  // A single low sinusoid resembles a closed-mouth hum. Exercise a
  // voiced spectrum with several bands, then move it between channels.
  const left=Float32Array.from({length:stride*n},(_,i)=>i>=stride*2&&i<stride*24?
    [280,700,1100,2600].reduce((a,h,k)=>a+.29*Math.sin(Math.PI*2*h*i/rate)/(k+1),0):0);
  const inverse=left.map(v=>-v);
  const silence=left.map(()=>0);
  const a=guide(n,left),b=guide(n,left,inverse),c=guide(n,silence,left);
  assert.deepEqual(b,a);assert.deepEqual(c,a);
  assert.ok(a.slice(2,24).some(v=>v.opening>.1));
  assert.ok([...a.slice(0,2),...a.slice(24)].every(v=>v.opening===0));
  assert.ok(a.every(v=>v.opening>=0&&v.opening<=1&&v.width>=.54&&v.width<=1.32));
  assert.ok(guide(n,silence.map(()=>.14)).every(v=>!v.opening));
  assert.throws(()=>guide(47,left));assert.throws(()=>guide(n,left,left.subarray(1)));
  left[4]=NaN;assert.throws(()=>guide(n,left));
});

test('one correction wins on its own frame, survives saving and can be reverted',async()=>{
  const first=correctMouth(settings,67,'closed');
  const next=correctMouth(first,0,'round');
  assert.equal(first.tweaks.length,1);assert.equal(settings.tweaks.length,0);
  const guided=Array.from({length:96},()=>({width:.86,opening:.7}));
  assert.deepEqual(lips(next,0,guided),{width:.6,opening:.68});
  assert.equal(lips(next,67,guided)?.opening,0);
  assert.equal(lips(next,68,guided),guided[68]);
  assert.equal(lips(next,1),undefined);
  assert.deepEqual(correctMouth(next,0,'auto'),first);
  assert.equal(correctMouth(next,0,'open').tweaks.length,2);
  assert.throws(()=>correctMouth(leap,0,'open'));
  for(const frame of [-1,96,NaN,4.2])assert.throws(()=>correctMouth(settings,frame,'open'));
  assert.throws(()=>readSettings({...next,shot:'run'}));
  const take={settings:next,voice:await localRecording(input,signal)};
  const {blob,name}=await writeTake(take,signal);
  const restored=await readTake(new File([blob],name),signal);
  assert.deepEqual(restored.settings,next);
  assert.equal(restored.voice?.name,'Aufnahme.wav');
  assert.deepEqual(new Uint8Array(await restored.voice!.arrayBuffer()),wave);
  assert.equal(await (await writeTake(restored,signal)).blob.text(),await blob.text());
  const silent=await writeTake({settings:leap},signal);
  assert.ok(silent.blob.size<1024);
  assert.deepEqual(await readTake(new File([silent.blob],silent.name),signal),{settings:leap});
});

test('altered drawings, embedded bytes, foreign drafts and incomplete files are rejected',async()=>{
  const {blob}=await writeTake({settings,voice:input},signal);
  const d=JSON.parse(await blob.text());
  for(const v of [undefined,[],null,{},'string',{...d,version:'ZERO-Cel-1'},{...d,settings:{...settings,sound:false}},
    {...d,track:null},{...d,id:'0'.repeat(64)},{...d,track:{...d.track,size:101}},
    {...d,track:{...d.track,data:d.track.data.slice(0,-2)+'xx'}},{...d,track:{...d.track,src:'external'}},
    {...d,settings:{...settings,seconds:0}},{...d,other:1}]){
    await assert.rejects(readTake(file(v),signal));
  }
  await assert.rejects(writeTake({settings:run,voice:input},signal));
  await assert.rejects(localRecording(new File([new Uint8Array(300)],'f.wav'),signal));
  await assert.rejects(localRecording(new File([new Uint8Array(8_000_000)],'f.wav'),signal));
  await assert.rejects(voiceGuide({settings:run,voice:input},signal));
  await assert.rejects(drawTake(leap,[],signal,()=>{}));
  await assert.rejects(buildTake({settings,voice:input},undefined,signal,()=>{},()=>{}));
});

test('only the effect switch is independent of the picture cache',()=>{
  assert.equal(pictureKey(settings),pictureKey({...settings,sound:false}));
  for(const s of [run,leap,{...settings,hd:false},{...settings,coat:'indigo' as const},
    {...settings,light:'night' as const},correctMouth(settings,15,'wide')]){
    assert.notEqual(pictureKey(s),pictureKey(settings));
  }
  const track=Array.from({length:96},()=>({width:.9,opening:.42}));
  const key=pictureKey(settings,track);
  assert.notEqual(key,pictureKey(settings));
  track[0].opening=0;
  assert.notEqual(pictureKey(settings,track),key);
  track[5].width=NaN;
  assert.throws(()=>pictureKey(settings,track));
});

test('abort terminates the in-flight drawing thread without accepting a partial sheet',async()=>{
  const keys=['Worker','OffscreenCanvas'];
  const old=keys.map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
  const stop=new AbortController();
  const calls:string[]=[];
  try{
    class DrawingThread {
      postMessage({frame,count}:{frame:number;count:number}){
        calls.push('requested '+frame+' of '+count);
        queueMicrotask(()=>stop.abort());
      }
      terminate(){calls.push('closed');}
    }
    Object.defineProperty(globalThis,'Worker',{value:DrawingThread,configurable:true});
    Object.defineProperty(globalThis,'OffscreenCanvas',{value:class {},configurable:true});
    await assert.rejects(drawTake(leap,undefined,stop.signal,()=>assert.fail('partial update')),{name:'AbortError'});
    assert.deepEqual(calls,['requested 0 of 84','closed']);
  }finally{
    keys.forEach((k,i)=>old[i]?Object.defineProperty(globalThis,k,old[i]!):Reflect.deleteProperty(globalThis,k));
  }
});

test('early cancellation leaves every rendering and persistence step untouched',async()=>{
  const stop=AbortSignal.abort();
  const fail=()=>assert.fail('cancelled job reached progress');
  for(const call of [()=>readTake(input,stop),()=>writeTake({settings},stop),()=>localRecording(input,stop),
    ()=>voiceGuide({settings,voice:input},stop),()=>drawTake(settings,undefined,stop,fail),
    ()=>buildTake({settings},undefined,stop,fail,fail)]){
    await assert.rejects(call(),{name:'AbortError'});
  }
});
