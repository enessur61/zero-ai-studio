import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYFRAME_CURVES, validKeyframes, encodeKeyframes, parseKeyframes, sampleKeyframes, insertKeyframe, readAuthoredBodyCue } from '../lib/creativeKeyframes.mjs';
import { bounceOut } from '../src/zero/vendor/d3-ease/bounce.mjs';
import { authoredBodySource, canAuthorBodyKeys, compileAuthoredBodyPrompt, defaultBodyKeyframes, BODY_RANGES } from '../lib/authoredBodyKeyframes.ts';
import { actorBodyAt } from '../lib/actorMotionTrack.mjs';
import { selectLocalCharacterMotion, assertMotionArchiveClear } from '../lib/localCharacterMotion.mjs';
import { compileSceneImageFocusTrack, trackedImageCover } from '../lib/imageFocusTrack.mjs';
import { compileVisualEffects } from '../lib/proceduralMedia.mjs';
import { compileLocalEdit, localTransitionKind } from '../lib/localSceneEdit.mjs';
import { planSceneEdit } from '../lib/filmStyleIntent.ts';
import { compileProjectMontage, defaultMontageDraft, prepareProjectMontage, renderPreparedMontage, type MontageProject, type MontageDraft } from '../src/zero/studio/projectMontage.ts';
import { compileMontageDirection, FOCUS_RANGES } from '../lib/montageDirection.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';

const near=(actual:number,expected:number)=>assert.ok(Math.abs(actual-expected)<1e-8, `${actual} != ${expected}`);
const scene:FilmScene={id:'one',index:0,title:'Dialog',location:'Zimmer',timeOfDay:'Nacht',durationSec:4,cameraMovement:'Statisch',characterIds:['elias'],narrationText:'',dialogueText:'Hallo',subtitleText:'Hallo',soundCue:'',imagePrompt:'',videoPrompt:'Renderstil: Raum 3D. Elias spricht.',status:'Entwurf'};
const project={id:'p',directorMode:'storyboard',assets:[],version:1,updatedAt:'2026-12-10'} as unknown as StudioProject;
const focusKeys=[[0,10,20,100],[30,80,40,130],[100,50,80,150]];
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=';

test('all curves hit irregular authored times exactly, remain in per-segment bounds, and bounce is genuine D3',()=>{
  const original=structuredClone(focusKeys);
  for(const curve of KEYFRAME_CURVES){
    for(const key of focusKeys){const sample=sampleKeyframes(focusKeys,key[0]/100,curve);sample.forEach((v,j)=>near(v,key[j+1]));}
    for(let i=0;i<=1000;i++){const p=i/1000;const [a,b]=p<=.3?focusKeys.slice(0,2):focusKeys.slice(1);const sample=sampleKeyframes(focusKeys,p,curve);sample.forEach((v,j)=>assert.ok(v>=Math.min(a[j+1],b[j+1])-1e-8&&v<=Math.max(a[j+1],b[j+1])+1e-8));}
  }
  near(sampleKeyframes(focusKeys,.15,'abprall')[0],10+70*bounceOut(.5));
  assert.notDeepEqual(sampleKeyframes(focusKeys,.15,'abprall'),sampleKeyframes(focusKeys,.15,'linear'));
  const next=insertKeyframe(focusKeys,FOCUS_RANGES,'linear',8)!;
  assert.deepEqual(next.map(row=>row[0]),[0,30,65,100]);
  assert.deepEqual(next[2],[65,65,60,140]);assert.deepEqual(focusKeys,original);
  assert.deepEqual(parseKeyframes(encodeKeyframes(focusKeys,FOCUS_RANGES,8),FOCUS_RANGES,8),focusKeys);
});

test('invalid, sparse, duplicate, nonfinite or unbounded keyframes cannot be encoded',()=>{
  for(const bad of [null,[],[[1,50,50,100],[100,50,50,100]],[[0,50,50,100],[0,20,20,100],[100,50,50,100]],[[0,NaN,0,100],[100,20,20,100]],[[0,0,0,151],[100,0,0,100]],[[0,0,0,100],,[100,0,0,100]],[[0,,0,100],[100,0,0,100]],[[0,0,0,100],[100,0,0,100,2]]]){
    assert.equal(validKeyframes(bad,FOCUS_RANGES,8),false);assert.throws(()=>encodeKeyframes(bad as never,FOCUS_RANGES,8),/Keyframes/);
  }
  assert.equal(parseKeyframes('0:50:50:100|100:Infinity:50:100',FOCUS_RANGES),undefined);
  assert.equal(insertKeyframe(focusKeys,FOCUS_RANGES,'linear',3),undefined);
});

test('authored body track round-trips and is consumed by the existing actor rig, legacy timing stays intact',()=>{
  const before=structuredClone(scene),draft=defaultBodyKeyframes();
  const prompt=compileAuthoredBodyPrompt(scene,project,{...draft,curve:'abprall'});
  const source=readAuthoredBodyCue(prompt)!;assert.equal(source.base,scene.videoPrompt);assert.deepEqual(source.keys,draft.keys);
  assert.deepEqual(authoredBodySource(prompt)?.draft,{...draft,curve:'abprall'});
  const key=actorBodyAt(prompt,.5,'speak')!;near(key.leftHand[1],.45);near(key.crouch,.12);
  near(actorBodyAt(prompt,.25,'speak')!.leftHand[1],.45*bounceOut(.5));
  const legacy=prompt.replace(/ Körperspur-Kurve:.*$/u,'');
  near(actorBodyAt(legacy,.25,'speak')!.leftHand[1],.225);
  near(actorBodyAt(legacy+' Körperspur-Kurve: abprall.',.25,'speak')!.leftHand[1],.225);
  assert.equal(actorBodyAt(prompt,.5,'door'),undefined);
  const edited=compileAuthoredBodyPrompt({...scene,videoPrompt:prompt},project,{...draft,curve:'linear'});
  assert.equal((edited.match(/Körperspur:/gu)??[]).length,1);near(actorBodyAt(edited,.25,'speak')!.leftHand[1],.225);
  assert.deepEqual(scene,before);
});

test('authoring does not replace imported motion, archived media, multi-actor or prop contact scenes',()=>{
  const cue=compileAuthoredBodyPrompt(scene,project,defaultBodyKeyframes());
  for(const bad of [{...scene,videoPrompt:cue.replace(/ Körperspur-Kurve:.*$/u,'')},{...scene,videoPrompt:cue+' extra'},{...scene,videoPrompt:scene.videoPrompt+' Choreografie: dialog.'},{...scene,videoPrompt:'Renderstil: Raum 3D. Elias öffnet die Tür.'},{...scene,imageUrl:'still'},{...scene,videoUrl:'clip'},{...scene,characterIds:['a','b']},{...scene,characterIds:['narrator']},{...scene,characterIds:[1 as never]},{...scene,durationSec:NaN},{...scene,videoPrompt:'Renderstil: Figur 2D. Elias spricht.',location:'Wiese'},{...scene,videoPrompt:scene.videoPrompt+' Renderstil: Figur 2D.'}]){
    assert.equal(canAuthorBodyKeys(bad,project),false);assert.throws(()=>compileAuthoredBodyPrompt(bad,project,defaultBodyKeyframes()));
  }
  assert.equal(canAuthorBodyKeys({...scene,videoPrompt:'Renderstil: Figur 2D. Elias spricht.'},project),true);
  assert.equal(canAuthorBodyKeys(scene,{...project,directorMode:'ltx-full'}),false);
  assert.equal(canAuthorBodyKeys(scene,{...project,assets:[{type:'video'} as never]}),false);
  assert.throws(()=>compileAuthoredBodyPrompt(scene,project,{keys:[[0,...Array(14).fill(-100)],[100,...Array(14).fill(0)]],curve:'linear'}),/Keyframes/);
});

test('existing automatic local motion selector reuses an exact authored cue only for same actor/style/action',()=>{
  const prompt=compileAuthoredBodyPrompt(scene,project,{...defaultBodyKeyframes(),curve:'dramatisch'});
  const source={...scene,videoPrompt:prompt},target={...scene,id:'two',index:1};
  const pick=selectLocalCharacterMotion([source,target],target.id,()=> 'speak')!;
  assert.equal(pick.tool,'reuse');assert.equal(pick.sourceSceneId,scene.id);
  assert.equal(readAuthoredBodyCue(pick.videoPrompt)?.cue,readAuthoredBodyCue(prompt)?.cue);
  assert.deepEqual(actorBodyAt(pick.videoPrompt,.2,'speak'),actorBodyAt(prompt,.2,'speak'));
  for(const other of [{...target,characterIds:['other']},{...target,videoPrompt:'Renderstil: Figur 2D. Elias spricht.'}])assert.equal(selectLocalCharacterMotion([source,other],other.id,()=> 'speak')?.tool,'procedural');
  const malformed={...source,videoPrompt:prompt+' extra'};
  assert.equal(selectLocalCharacterMotion([malformed,target],target.id,()=> 'speak')?.tool,'procedural');
});

test('focus keys use exact scene time, clamp crop coverage, and reject video/conflicting cue tracks',()=>{
  const cue=compileMontageDirection({camera:'Statisch',focusKeys:{keys:focusKeys,curve:'abprall'}});
  const shot={imageUrl:png,videoPrompt:cue};const track=compileSceneImageFocusTrack(shot)!;
  assert.equal(track.clock,'scene');near(track.x(.3),.8);near(track.y(.3),.4);near(track.zoom(.3),1.3);
  for(let i=0;i<=100;i++){const r=trackedImageCover(track,i/100,720,1280,1920,1080)!;assert.ok(r.x<=0&&r.y<=0&&r.x+r.drawW>=720-1e-9&&r.y+r.drawH>=1280-1e-9);}
  assert.equal(compileSceneImageFocusTrack(shot,true),undefined);
  assert.equal(compileSceneImageFocusTrack({...shot,videoUrl:'clip'}),undefined);
  for(const videoPrompt of [cue+' '+cue,cue+' Motivspur: 0:0:100|100:100:100.',cue+' Motivfokus: links.',cue+' Kamerarhythmus: hero.',cue.replace('abprall','invalid')])assert.equal(compileSceneImageFocusTrack({...shot,videoPrompt}),undefined);
  assert.throws(()=>compileMontageDirection({camera:'Schwenk Links',focusKeys:{keys:focusKeys,curve:'sanft'}}));
  assert.throws(()=>compileMontageDirection({camera:'Statisch',effect:'arbitrary' as never}));
});

test('montage compiler passes authored keys, effects and transitions to existing render contracts without changing timing or media',async()=>{
  const p={id:'m',version:1,updatedAt:'now',assets:[{id:'one',type:'image',title:'1',url:png},{id:'two',type:'image',title:'2',url:png}]} as MontageProject;
  const draft:MontageDraft={...defaultMontageDraft(p),shots:[{assetId:'one',durationSec:4,camera:'Statisch',caption:'Erste',focusKeys:{keys:focusKeys,curve:'linear'},effect:'regen',look:'kühl',finish:'vignette'},{assetId:'two',durationSec:3,camera:'Statisch',caption:'Zweite',transition:'iris'}]};
  const baseline=compileProjectMontage(p,{...draft,shots:draft.shots.map(({assetId,durationSec,camera,caption})=>({assetId,durationSec,camera,caption}))});
  const plan=compileProjectMontage(p,draft);assert.equal(plan.durationSec,baseline.durationSec);assert.equal(plan.subtitleSrt,baseline.subtitleSrt);
  assert.deepEqual(plan.sourceAssets,baseline.sourceAssets);assert.notEqual(plan.draft.shots[0].focusKeys?.keys,focusKeys);
  const effect=compileVisualEffects(plan.scenes[0].videoPrompt,0)!;assert.equal(effect.effect,'regen');assert.equal(effect.look,'kühl');assert.equal(effect.post,'vignette');
  const edit=compileLocalEdit(plan.scenes[1].videoPrompt);assert.equal(localTransitionKind(edit,false,false,false),'iris');assert.equal(localTransitionKind(edit,true,false,false),undefined);
  assert.ok(planSceneEdit(plan.scenes[0],plan.scenes[1],72,24).transitionFrames>0);
  const signal=new AbortController().signal;
  const prepared=await prepareProjectMontage(plan,signal,async()=>({width:1920,height:1080}));
  const output=await renderPreparedMontage(prepared,async opts=>{
    assert.equal(opts.scenes[0].videoPrompt,plan.scenes[0].videoPrompt);assert.ok(compileSceneImageFocusTrack(opts.scenes[0]));assert.equal(opts.requireSceneStills,true);assert.equal(opts.allowOwnServerCpuMp4,false);
    const blob=new Blob(['fixture'],{type:'video/mp4'});return {blob,videoUrl:URL.createObjectURL(blob),mimeType:'video/mp4',durationSec:7,sizeBytes:blob.size,hasAudioTrack:false,audioTrackMetadataVerified:true,videoDecodeVerified:true,browserAudioTrackDetected:null,subtitleSrt:plan.subtitleSrt};
  },signal);
  URL.revokeObjectURL(output.video.videoUrl);
});

test('same archive guard used by authored-keyframe save rejects stored or uncertain clips',async()=>{
  const c=new AbortController();let localChecks=0;
  const fetcher=(status:number)=>async()=>new Response(null,{status});
  await assertMotionArchiveClear('p','one',c.signal,fetcher(404),async()=>{localChecks++;return false;});
  assert.equal(localChecks,1);
  for(const status of [200,401,500]) await assert.rejects(assertMotionArchiveClear('p','one',c.signal,fetcher(status),async()=>assert.fail('local check after protected response')));
  await assert.rejects(assertMotionArchiveClear('p','one',c.signal,fetcher(404),async()=>true));
  c.abort();await assert.rejects(assertMotionArchiveClear('p','one',c.signal,async()=>assert.fail('aborted fetch'),async()=>false),{name:'AbortError'});
});
