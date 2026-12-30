import assert from 'node:assert/strict';
import {test} from 'node:test';
import {lanternAt,lanternCue,lanternGiver,graspLantern,blendPosition} from '../src/zero/studio/stageLantern.ts';
import {articulateHand,dialogueReach} from '../src/zero/studio/facialPerformance.ts';
import {prepareLocalStoryboardTools} from '../src/zero/intelligence/storyboardTool.ts';
import {solveMotionLimb} from '../lib/actorMotionTrack.mjs';
import {drawNarrativeScene3d} from '../lib/narrativeScene3d.ts';

type Vec=[number,number,number];
const ids=['ida','jaro'],cast=[{id:'jaro',name:'Jaro'},{id:'ida',name:'Ida'}];
const dist=(a:Vec,b:Vec)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const text='Am Steg ziehen Wolken auf. Ida reicht Jaro die Laterne. Eine sichtbare Figur spricht.';
const scene={id:'s',videoPrompt:text,durationSec:20,characterIds:ids,speechTurns:[{speakerId:'jaro',text:'Danke.'}]};
const options={fullClipMode:false,generateImages:false,offlineOnly:true,localDialogueStage:true,
  styleSource:'unspecified',styles:[],excludedStyles:[],cast};

test('a named handoff resolves the actual scene order independently of the cast list, without guessing',()=>{
  const plan=prepareLocalStoryboardTools([scene],options);
  const rendered=plan.scenes[0].videoPrompt;
  assert.equal(lanternGiver(rendered,20),-1);
  assert.equal(lanternGiver(rendered,5.9),undefined);
  assert.equal(lanternGiver(rendered+' Rolle 2 Körperspur: 0.',20),undefined);
  assert.equal(lanternGiver(rendered+' Requisite: Laterne 2 an 1.',20),undefined);
  const switched=prepareLocalStoryboardTools([{...scene,characterIds:[...ids].reverse()}],options);
  assert.equal(lanternGiver(switched.scenes[0].videoPrompt,20),1);
  assert.equal(prepareLocalStoryboardTools(plan.scenes,options).scenes,plan.scenes);
  assert.deepEqual({...plan.scenes[0],videoPrompt:text},scene);
  for(const prompt of ['Ida reicht Jaro die Laterne nicht.','Ida reicht Jaro die Laterne zurück.',
    'Ida reicht Ida die Laterne.','Mara reicht Jaro die Laterne.','Ida sucht die Laterne.',
    'Ida reicht Jaro die Laterne?','„Ida reicht Jaro die Laterne.“',text+' Jaro gibt Ida die Laterne.',
    text+' Choreografie: ruhig.',text+' Raumweg: gemeinsam.'])assert.equal(lanternCue(prompt,ids,cast),undefined);
  assert.equal(lanternCue(text,ids,[...cast,{id:'other',name:'Ida'}]),undefined);
  for(const tweak of [{cast:undefined},{offlineOnly:false},{fullClipMode:true}]) {
    assert.equal(lanternGiver(prepareLocalStoryboardTools([scene],{...options,...tweak}).scenes[0].videoPrompt,20),undefined);
  }
  for(const old of [{...scene,videoUrl:'fixed'},{...scene,imageUrl:'fixed'},{...scene,durationSec:5.95}])assert.equal(lanternGiver(
    prepareLocalStoryboardTools([old],options).scenes[0].videoPrompt,20),undefined);
});

test('both transfer directions retain a firm grip, fixed arm lengths and an uninterrupted, damped swing at every 120 Hz step',()=>{
  for(const giver of [-1,1] as const) {
    let previous:Vec|undefined, peak=0, both=0;
    for(let i=0;i<=1200;i++){
      const t=i/120,lamp=lanternAt(t,giver);
      if(previous)assert.ok(dist(lamp.center,previous)<.005);
      previous=lamp.center;
      peak=Math.max(peak,Math.abs(lamp.angle));
      assert.ok(Math.abs(dist(lamp.bar,lamp.center)-.238)<1e-8);
      assert.ok(lamp.center[1]>.8);
      const left=lamp.grip(-1),right=lamp.grip(1);
      assert.equal(Math.max(left.weight,right.weight),1);
      if(left.weight===1 && right.weight===1)both++;
      assert.ok(Math.abs(dist(left.anchor,right.anchor)-.174)<1e-8);
      for(const grip of [left,right]) {
        const {side}=grip,index=side===-1?1:0;
        for(const y of [1.35,1.49]){
          const start:Vec=[.43*side+.024*Math.sin(t*2),y,.15];
          const beat=dialogueReach(start,index,side,'jaro',{speakerId:'jaro',turnProgress:t/10,amplitude:1,direction:'actor-urgent'});
          const target=blendPosition(beat.wrist,grip.wrist,grip.weight);
          const arm=solveMotionLimb(start,target,beat.pole,.30,.28)!;
          assert.ok(dist(arm.end,target)<1e-7);
          assert.ok(Math.abs(dist(start,arm.joint)-.3)<1e-7);
          assert.ok(Math.abs(dist(arm.joint,arm.end)-.28)<1e-7);
          const held=graspLantern(articulateHand(arm.end,arm.joint,index,beat.lift),arm.end,grip);
          for(const [base,joint,tip] of held.digits) {
            assert.ok(dist(arm.end,tip)<.15 && dist(base,joint)<.05 && dist(joint,tip)<.05);
            if(grip.weight===1)assert.ok(dist(tip,grip.anchor)<.047);
          }
        }
      }
    }
    assert.ok(peak>.025 && peak<.18 && both>=120);
    assert.ok(Math.abs(lanternAt(8.7,giver).angle)<.001);
    assert.equal(lanternAt(0,giver).grip(giver).weight,1);
    assert.equal(lanternAt(1199,giver).grip(giver).weight,0);
  }
});

test('the real renderer holds a common shot during the exchange, then restores dialogue shots and allows exact seeking',()=>{
  const prompt=prepareLocalStoryboardTools([scene],options).scenes[0].videoPrompt;
  const draw=(seconds:number,cut:boolean)=>{
    const coords:number[]=[];
    const path=(...v:number[])=>{assert.ok(v.every(Number.isFinite));coords.push(...v);};
    const gradient=()=>({addColorStop(){}});
    const ctx={save(){},restore(){},fillRect:path,beginPath(){},closePath(){},moveTo:path,lineTo:path,ellipse:path,
      fill(){},stroke(){},createLinearGradient:gradient,createRadialGradient:gradient} as unknown as CanvasRenderingContext2D;
    assert.ok(drawNarrativeScene3d(ctx,360,640,seconds/20,prompt,20,'Hafen','',0,undefined,ids,
      {speakerId:'jaro',amplitude:.5,turnProgress:.45,shot:cut?{actorId:'jaro',progress:.44}:undefined},'Nacht'));
    return coords;
  };
  const shared=draw(3,true);
  assert.deepEqual(shared,draw(3,false));
  assert.notDeepEqual(shared,draw(1.45,true));
  assert.notDeepEqual(draw(9,true),draw(9,false));
  assert.deepEqual(shared,draw(3,true));
});
