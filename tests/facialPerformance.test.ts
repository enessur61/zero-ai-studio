import assert from 'node:assert/strict';
import {test} from 'node:test';
import { articulateHand, dialogueExpression, dialogueReach, mouthSection, sculptFace } from '../src/zero/studio/facialPerformance.ts';
import { drawNarrativeScene3d, narrativeCamera3d, projectNarrativePoint } from '../lib/narrativeScene3d.ts';
import { dialogueCamera } from '../src/zero/studio/dialogueCamera.ts';
import { compileEnsemble, ensembleAt } from '../lib/ensembleStage.mjs';
import { solveMotionLimb } from '../lib/actorMotionTrack.mjs';

type Vec=[number,number,number];
const active={speakerId:'jaro',amplitude:.9,focus:1,turnProgress:.39,direction:'actor-joyful',mouthShape:{opening:1,width:1.04}};
const ids=['jaro','ida'];
const script='Er spricht. Renderstil: Raum 3D. Ensemble: dialog.';
const dist=(a:Vec,b:Vec)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

test('closed lips, moving jaw and pursing remain distinct and bounded across all accepted mouth shapes',()=>{
  const closed=mouthSection(0,1,0,0),open=mouthSection(0,1,1,0);
  assert.equal(closed.jaw,0);
  assert.ok(open.jaw>.014 && open.lower<closed.lower && open.upper>closed.upper);
  assert.ok(closed.lower-open.lower>open.upper-closed.upper);
  assert.ok(mouthSection(0,.54,.5,0).depth>mouthSection(0,1.3,.5,0).depth+.009);
  for(const w of [.5,.8,1,1.4]) for(const smile of [-.011,0,.011]) for(let i=-16;i<=16;i++) {
    const seal=mouthSection(i/16,w,0,smile);
    assert.equal(seal.gap,0);
    for(const aperture of [.05,.4,.7,1]) {
      const row=mouthSection(i/16,w,aperture,smile);
      assert.ok(row.outerTop>=row.upper && row.upper>=row.lower && row.lower>=row.outerBottom);
      assert.ok(row.gap<=.041 && Math.abs(row.x)<.06);
      if(Math.abs(i)===16) assert.equal(row.gap,0);
    }
  }
});
test('listener nods independently of amplitude, and neither face follows narration or the adjacent line',()=>{
  const still=dialogueExpression(1,-1,'ida');
  const reaction=dialogueExpression(1,-1,'ida',active);
  assert.notDeepEqual(reaction,still);
  assert.deepEqual(reaction,dialogueExpression(1,-1,'ida',{...active,amplitude:0,mouthShape:undefined}));
  assert.deepEqual(dialogueExpression(1,-1,'ida',{...active,speakerId:'narrator'}),still);
  for(const turnProgress of [0,1]) assert.deepEqual(dialogueExpression(1,-1,'ida',{...active,turnProgress}),still);
  assert.ok(dialogueExpression(1,1,'jaro',active).smile>0);
  assert.ok(dialogueExpression(1,1,'jaro',{...active,direction:'actor-sad'}).smile<0);
  let blinkA=0,blinkB=0;
  for(let f=0;f<=240;f++){
    const a=dialogueExpression(f/24,-1,'jaro',active),b=dialogueExpression(f/24,1,'ida',active);
    if(a.squint<.12)blinkA++;
    if(b.squint<.12)blinkB++;
    assert.ok(a.squint>=0 && a.squint<=1 && Math.abs(a.pitch)<.14);
    assert.deepEqual(dialogueExpression(f/24,-1,'jaro',active),a);
  }
  assert.ok(blinkA>0 && blinkB>0);
});
test('the face is an actual relief mesh with stable topology for the lips, teeth and chin, including a blink',()=>{
  function vertices(opening:number,eyes:number) {
    const mesh:Vec[]=[];
    const materials=new Set<string>();
    sculptFace((polygon,colour)=>{
      assert.ok(polygon.length>=3);
      mesh.push(...polygon);
      materials.add(colour.join(','));
    },{width:1.06,opening,expression:dialogueExpression(1,-1,'jaro',active),gaze:.006,eyes,brow:.4,
      skin:[190,136,105],hair:[38,33,27],iris:[76,110,142]});
    for(const v of mesh)assert.ok(v.every(n=>Number.isFinite(n) && Math.abs(n)<.27));
    return {chin:Math.min(...mesh.map(p=>p[1])),materials};
  }
  const closed=vertices(0,1),open=vertices(.95,1),blink=vertices(.95,0);
  assert.ok(closed.chin>open.chin+.015);
  assert.ok(open.materials.has('233,220,192') && !closed.materials.has('233,220,192'));
  assert.ok(open.materials.has('76,110,142') && !blink.materials.has('76,110,142'));
  assert.equal(open.chin,blink.chin);
});
test('each mirrored arm keeps both segment lengths, a continuous wrist, four fingers and one opposed thumb',()=>{
  for(const side of [-1,1])for(const index of [0,1]){
    let before:Vec|undefined;
    const start:Vec=[side*.6+(index?1:-1)*.22,1.42,.15];
    for(let i=0;i<=120;i++){
      const voice={...active,turnProgress:i/120};
      const beat=dialogueReach(start,index,side,'jaro',voice);
      assert.equal(dialogueReach(start,index,side,'ida',voice).lift,0);
      if(i===0||i===120)assert.equal(beat.lift,0);
      const arm=solveMotionLimb(start,beat.wrist,beat.pole,.30,.28)!;
      assert.ok(Math.abs(dist(start,arm.joint)-.30)<1e-8);
      assert.ok(Math.abs(dist(arm.end,arm.joint)-.28)<1e-8);
      assert.ok(dist(arm.end,beat.wrist)<1e-8);
      if(before)assert.ok(dist(arm.end,before)<.019);
      before=arm.end;
      const {palm,digits}=articulateHand(arm.end,arm.joint,index,beat.lift);
      assert.equal(digits.length,5);
      assert.equal(new Set(digits.map(d=>d[2].join(','))).size,5);
      assert.ok(Math.abs(dist(palm,arm.end)-.059)<1e-8);
      for(const [a,b,c] of digits) {
        assert.ok(dist(a,b)<.05 && dist(b,c)<.05 && dist(c,arm.end)<.15);
      }
    }
  }
});
test('portrait edits keep both actors’ head envelopes and chin above the subtitle band at either end of the move',()=>{
  const actors=ensembleAt(compileEnsemble(script,ids,'speak'),.33,20);
  for(const actor of actors)for(const progress of [0,.5,1])for(const [w,h] of [[320,568],[390,844],[720,1280],[1280,720]]){
    const lens=dialogueCamera(actors,{actorId:actor.id,progress})!;
    const camera=narrativeCamera3d(w,h,lens.eye,lens.target);
    for(const x of [-.145,.145])for(const y of [1.435,1.975]){
      const head=projectNarrativePoint(camera,[actor.x+x,y,actor.z-.1])!;
      assert.ok(head.y>.03*h && head.y<.59*h && head.x>.025*w && head.x<.975*w);
    }
  }
});
test('the real renderer respects explicit actor tracks, unvoiced turns and unrelated roles',()=>{
  const draw=(speakerId:string,opening:number,amplitude:number,suffix='')=>{
    const coords:number[]=[];
    const path=(...v:number[])=>coords.push(...v);
    const ctx={save(){},restore(){},fillRect:path,beginPath(){},closePath(){},moveTo:path,lineTo:path,ellipse:path,
      fill(){},stroke(){},createRadialGradient(){return {addColorStop(){}}}} as unknown as CanvasRenderingContext2D;
    assert.ok(drawNarrativeScene3d(ctx,390,844,.37,script+suffix,12,'Werkhalle','',0,undefined,ids,
      {...active,speakerId,amplitude,mouthShape:{opening,width:1}}));
    return coords;
  };
  assert.notDeepEqual(draw('jaro',1,.8),draw('jaro',0,.8));
  assert.deepEqual(draw('jaro',1,0),draw('jaro',0,0));
  assert.deepEqual(draw('missing',1,.8),draw('narrator',0,.8));
  const custom=' Rolle 1 Phonemspur: 0:M | 100:M. Rolle 1 Mimikspur: 0:0:0:80:0 | 100:0:0:80:0.';
  assert.deepEqual(draw('jaro',1,.8,custom),draw('jaro',0,.8,custom));
});
