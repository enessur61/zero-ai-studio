import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narratorDirectionForScene, narratorDirectionForLine, narratorSceneGain } from '../lib/narratorDirection.ts';
import { captureContinuationFrame } from '../lib/sceneClipContinuity.ts';
import { prepareDirectorClipReference } from '../lib/directorClipReference.ts';

test('single narrator performance takes precedence over a conflicting dark scene title', () => {
  const scene = { title: 'Alarm im Flur', soundCue: 'Sirene', narrationText: 'Ganz leise sprach er weiter.' };
  assert.equal(narratorDirectionForScene('Mystery', scene), 'quiet');
  assert.equal(narratorSceneGain('Mystery', scene), 0.76);
  assert.equal(narratorDirectionForScene('Mystery', {...scene, narrationText: 'Es tut mir leid.'}), 'narrator-sad');
  assert.equal(narratorDirectionForScene('Mystery', {...scene, speechTurns: [{speakerId:'narrator',text:'Wir haben es geschafft.'}]}), 'narrator-joyful');
});
test('individual voice cues and mixed narration retain their separate contracts', () => {
  const scene = { title:'Alarm im Flur',soundCue:'Regen',speechTurns:[{speakerId:'narrator',text:'Der Alarm begann.'},{speakerId:'narrator',text:'Ganz leise hörte er zu.'}] };
  assert.equal(narratorDirectionForScene('Mystery',scene),'urgent');
  assert.equal(narratorDirectionForLine('Mystery',scene,scene.speechTurns[1].text),'quiet');
  assert.equal(narratorSceneGain('Mystery',scene),1);
  assert.equal(narratorSceneGain('Mystery',{...scene,speechTurns:[scene.speechTurns[1],{speakerId:'mara',text:'Hallo!'}]}),1);
  assert.equal(narratorDirectionForScene('Drama',{title:'Alarm',soundCue:'',narrationText:'Ganz leise.'}),'narrator-soft');
});

const url = '/api/projects/p/videos/a';
function fixture(change: (v: { time:number; duration:number; videoWidth:number; error:object|null }) => void = () => {}) {
  let draws = 0;
  class Video extends EventTarget {
    duration=5; videoWidth=1080; videoHeight=1920; readyState=2; seeking=false; error: object|null=null;
    muted=false; playsInline=false; preload=''; src=''; time=0; released=false;
    get currentTime(){ return this.time; }
    set currentTime(t:number){ this.time=t; change(this); this.dispatchEvent(new Event('seeked')); }
    load(){ if(this.src) this.dispatchEvent(new Event('loadeddata')); }
    pause(){}
    removeAttribute(){ this.src='';this.released=true; }
  }
  const video=new Video();
  const canvas={width:0,height:0,getContext(){return {drawImage(){draws++;}};},toBlob(cb:(b:Blob)=>void){cb(new Blob(['fixture'],{type:'image/jpeg'}));}};
  return {video,canvas,draws:()=>draws,createVideo:()=>video as unknown as HTMLVideoElement,createCanvas:()=>canvas as unknown as HTMLCanvasElement};
}
// A successful seek event alone does not establish a valid decoded frame.
test('changed decoder metadata and nonfinite seek time cannot become a continuation image', async () => {
  for(const change of [
    (v: ReturnType<typeof fixture>['video'])=>{v.time=NaN;},
    (v: ReturnType<typeof fixture>['video'])=>{v.duration=9;},
    (v: ReturnType<typeof fixture>['video'])=>{v.videoWidth=720;},
    (v: ReturnType<typeof fixture>['video'])=>{v.error={};},
  ]) {
    const f=fixture(change);
    await assert.rejects(captureContinuationFrame(url,undefined,f.createVideo,f.createCanvas,3));
    assert.equal(f.draws(),0); assert.ok(f.video.released);
  }
});
test('stable continuation frame uses the visible cut and releases decoder and canvas',async()=>{
  const f=fixture();
  const result=await captureContinuationFrame(url,undefined,f.createVideo,f.createCanvas,3);
  assert.equal(result.type,'image/jpeg');assert.equal(f.video.time,2.95);assert.equal(f.draws(),1);
  assert.ok(f.video.released);assert.equal(f.canvas.width,0);
});
test('Director falls back to explicit scene image after invalid previous frame without another provider call',async()=>{
  const a={id:'a',durationSec:3,characterIds:['elias'],location:'Flur',timeOfDay:'Nacht'};
  const b={...a,id:'b',imageUrl:'data:image/png;base64,AAAA'};
  const f=fixture(v=>{v.time=NaN;});
  const result=await prepareDirectorClipReference([a,b],b,'p',new Map([['a',url]]),[],undefined,(source,duration,signal)=>captureContinuationFrame(source,signal,f.createVideo,f.createCanvas,duration));
  assert.equal(result.continuesShot,false);assert.equal(result.image?.type,'image/png');assert.match(result.warning??'',/Bildreferenz/);assert.equal(f.draws(),0);
});
