import test from 'node:test';
import assert from 'node:assert/strict';
import {CHECK_RATE,compareDialogue,sampleLipTargets,inspectDialogueClock} from '../src/zero/studio/dialogueInspection.ts';
import {LIP_WIDTH as width,LIP_HEIGHT as height,readLipPixels} from '../src/zero/studio/dialoguePixels.ts';
import {canInspectDialogue,inspectDialogueMovie} from '../src/zero/studio/inspectDialogueMovie.ts';
import type {StudioProject} from '../src/types/zero.ts';

const f=CHECK_RATE;
const source=Float32Array.from({length:f*2},(_,i)=>Math.sin(i*i/2800)*.05+Math.sin(2.1*i+.002*i*i)*.12);
function check(shift:number) {
  const film=new Float32Array(f*6);
  film.set(source.map(x=>.55*x),f*3+shift);
  return compareDialogue(source,f,0,source.length,3,film);
}
test('a different line, silence, gaps or more than one frame of delay cannot count as confirmed',()=>{
  for(const shift of [0,23,333,-201]) {
    const data=check(shift);
    assert.ok(data.matched && data.correlation>.99);
    assert.equal(data.lagMs,shift/8);
  }
  for(const shift of [-1200,334,-334,405,2354])assert.equal(check(shift).matched,false);
  const blank=new Float32Array(source.length);
  assert.equal(compareDialogue(blank,f,0,blank.length,0,source).matched,false);
  assert.equal(compareDialogue(source,f,0,blank.length,0,blank).matched,false);
  assert.equal(compareDialogue(source,f,0,blank.length,0,source.slice().reverse()).matched,false);
  const repeated=Float32Array.from({length:source.length},(_,i)=>Math.sin(i*Math.PI/12));
  assert.equal(compareDialogue(repeated,f,0,repeated.length,0,repeated).matched,false);
  assert.equal(compareDialogue(source,f,0,blank.length,0,source.slice(0,2000)).matched,false);
  assert.equal(compareDialogue(source,f,0,10,0,source).matched,false);
});
test('both phoneme groups get a bounded, ordered sample covering the whole cut',()=>{
  const points=Array.from({length:400},(_,i)=>({scene:1,line:1,frame:i,vowel:i%10!==0,side:1 as const}));
  const chosen=sampleLipTargets(points,48);
  assert.equal(chosen.length,88);
  assert.equal(chosen.filter(p=>!p.vowel).length,40);
  assert.ok(chosen[0].frame<6 && chosen.at(-1)!.frame>390);
  assert.ok(chosen.slice(1).every((p,i)=>chosen[i].frame<p.frame));
  assert.throws(()=>sampleLipTargets(points,999));
});

function box(gap:number,brightness:number) {
  const a=new Uint8ClampedArray(width*height*4);
  for(let y=214;y<342;y++)for(let x=108;x<=248;x++) {
    const c=x>=160&&x<197&&y>=270&&y<270+gap?[56,28,33]:[188,140,110];
    a.set([...c.map(v=>v*brightness),255],(y*width+x)*4);
  }
  return a;
}
test('mouth inspection uses a visible trough in actual pixels and can abstain',()=>{
  for(const light of [.48,.75,1,1.2]){
    assert.equal(readLipPixels(box(1,light))?.shape,'sealed');
    assert.equal(readLipPixels(box(3,light))?.shape,'unclear');
    assert.equal(readLipPixels(box(9,light))?.shape,'open');
    assert.equal(readLipPixels(box(0,light)),undefined);
  }
  assert.equal(readLipPixels(new Uint8Array(39)),undefined);
  assert.equal(readLipPixels(new Uint8Array(width*height*4)),undefined);
  assert.equal(readLipPixels(box(8,.13)),undefined);
  const covered=box(9,.88);
  for(let i=3;i<covered.length;i+=4)covered[i]=0;
  assert.equal(readLipPixels(covered),undefined);
});

test('a shifted frontal close-up follows two lit eyes above the mouth and rejects isolated edge marks',()=>{
  const image=box(1,1);
  const pixel=(x:number,y:number,color:number[])=>image.set([...color,255],4*(y*width+x));
  for(let y=245;y<359;y++)for(let x=219;x<330;x++)pixel(x,y,[188,140,110]);
  // The actual mouth lies outside the original scan, with a central
  // horizontal dark mark still visible. One bright edge is insufficient.
  for(let y=316;y<325;y++)for(let x=252;x<288;x++)pixel(x,y,[56,28,33]);
  assert.equal(readLipPixels(image)?.shape,'sealed');
  for(const eye of [243,297]){
    for(let x=eye-9;x<=eye+9;x++){
      for(let y=259;y<263;y++)pixel(x,y,[38,33,30]);
      for(let y=263;y<267;y++)pixel(x,y,[210,184,161]);
    }
    if(eye===243)assert.equal(readLipPixels(image)?.shape,'sealed');
  }
  const result=readLipPixels(image);
  assert.equal(result?.shape,'open');
  assert.equal(result?.x,270);
  assert.equal(result?.y,320);
  for(let y=270;y<=290;y++)for(let x=230;x<315;x++)pixel(x,y,[75,82,92]);
  assert.equal(readLipPixels(image)?.shape,'sealed');
});

test('one compressed row cannot separate an open mouth from its lower lip',()=>{
  const picture=box(10,.9);
  for(let x=160;x<197;x++){
    // At very low intensity, a one-count rounding of green changes the
    // chroma classification. A broad lip below must not win on its own.
    picture.set([30,25,22,255],4*(278*width+x));
    for(let y=280;y<282;y++)picture.set([128,53,66,255],4*(y*width+x));
  }
  for(let y=279;y<282;y++)for(const x of [159,197])
    picture.set([126,61,75,255],4*(y*width+x));
  assert.equal(readLipPixels(picture)?.shape,'open');
  for(const colour of [[30,25,22],[230,225,222],[35,26,118]]){
    const empty=box(0,1);
    for(let y=270;y<280;y++)for(let x=160;x<197;x++)empty.set([...colour,255],4*(y*width+x));
    assert.equal(readLipPixels(empty),undefined);
  }
});

test('a narrow warm lip has local green contrast when the red channel nearly matches skin',()=>{
  const picture=box(0,1);
  const band=(rgb:number[],start:number,stop:number)=>{
    for(let y=start;y<stop;y++)for(let x=162;x<193;x++)picture.set([...rgb,255],4*(y*width+x));
  };
  for(const light of [.75,1,1.3]){
    const colour=(rgb:number[])=>rgb.map(v=>v*light);
    band(colour([118,74,51]),240,300);
    band(colour([110,38,33]),268,270);
    assert.equal(readLipPixels(picture)?.shape,'sealed');
    for(const paint of [[117,57,38],[108,51,80],[124,31,20],[109,39,99]]){
      band(colour(paint),268,270);
      assert.equal(readLipPixels(picture),undefined);
    }
    // A broad flat patch alone is not a closed mouth.
    band(colour([110,38,33]),265,277);
    assert.equal(readLipPixels(picture),undefined);
  }
});

test('a dark mouth split by a dim row requires a second, contiguous brightness measurement',()=>{
  const picture=box(0,.68);
  const mark=(from:number,until:number,left:number,right:number,rgba:number[])=>{
    for(let y=from;y<until;y++)for(let x=left;x<right;x++)picture.set(rgba,4*(y*width+x));
  };
  mark(270,273,160,197,[38,17,20,255]);
  mark(273,274,160,197,[16,11,13,255]);
  mark(274,276,160,197,[35,13,16,255]);
  const result=readLipPixels(picture);
  assert.equal(result?.shape,'open');
  assert.equal(result?.depth,6);
  assert.equal(result?.basis,'luma');
  for(const band of [[110,84,66,255],[10,14,62,255],[0,0,0,255],[16,11,13,0]]){
    mark(273,274,160,197,band);
    assert.equal(readLipPixels(picture)?.shape,'unclear');
  }
  // One short dark mark is insufficient evidence across the aperture.
  mark(273,274,176,181,[16,11,13,255]);
  assert.equal(readLipPixels(picture)?.shape,'unclear');
  // Shadow below the line or a lone dark line cannot supply the evidence.
  mark(273,276,160,197,[122,88,69,255]);
  mark(276,283,160,197,[11,8,7,255]);
  assert.equal(readLipPixels(picture)?.shape,'unclear');
});

test('a dark desaturated band inside the lips stays open after a small chroma rounding change',()=>{
  const picture=box(6,.9);
  for(let blue=42;blue<=52;blue++) {
    for(let y=271;y<=274;y++)for(let x=160;x<197;x++) {
      picture.set([45,24,blue,255],4*(y*width+x));
    }
    assert.equal(readLipPixels(picture)?.shape,'open');
  }
  for(let y=270;y<276;y++)for(let x=160;x<197;x++)
    picture.set([45,24,110,255],4*(y*width+x));
  assert.equal(readLipPixels(picture),undefined);
});

const project={targetDurationSec:80,directorMode:'storyboard',directorInput:{offlineOnly:true,
  localCast:[{speakerId:'jaro',voice:'thorsten'}]},scenes:[{durationSec:80}]} as unknown as StudioProject;
const example={durationSec:80,mimeType:'video/mp4',blob:new Blob(['demo'],{type:'video/mp4'}),sizeBytes:4,
  hasAudioTrack:true,audioTrackMetadataVerified:true,videoDecodeVerified:true};
test('independent titles, actor IDs and an eSpeak pair are eligible, ambiguous casts never are',()=>{
  const local=(localCast:unknown)=>({...project,title:'Die Brücke',directorInput:{offlineOnly:true,localCast}} as StudioProject);
  const a={speakerId:'alpha',voice:'f2'},b={speakerId:'guest',voice:'m4'};
  assert.ok(canInspectDialogue(example,local([a,b])));
  assert.ok(canInspectDialogue(example,local([b,a,{speakerId:'narrator',voice:'de'}])));
  for(const rows of [[a],[a,{...b,voice:'f2'}],[b,{...b,voice:'f2'}],[b,{...a,voice:'unbekannt'}],
    [a,{...b,voice:'de'}],[a,{speakerId:'narrator',voice:'de'}],[],null]){
    assert.ok(!canInspectDialogue(example,local(rows)));
  }
});
test('no film, web clips, changed timing and incomplete proof never produce a positive visual report',async()=>{
  assert.ok(canInspectDialogue(example,project));
  for (const fields of [{sizeBytes:5},{hasAudioTrack:false},{fullSceneClipsUsed:true},{blob:undefined},
      {audioTrackMetadataVerified:false},{durationSec:120},{videoDecodeVerified:false}]){
    assert.ok(!canInspectDialogue({...example,...fields},project));
  }
  assert.ok(!canInspectDialogue(example,{...project,directorInput:undefined}));
  const ac=new AbortController();
  await assert.rejects(inspectDialogueMovie(example,project,ac.signal));
  await assert.rejects(inspectDialogueClock(project,new Float32Array(f*80),{createBuffer(){throw Error();}},ac.signal));
  ac.abort();
  await assert.rejects(inspectDialogueMovie(example,project,ac.signal),{name:'AbortError'});
});
