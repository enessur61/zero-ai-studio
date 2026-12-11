import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareLocalStoryboardTools} from '../src/zero/intelligence/storyboardTool.ts';
import {compileEnsemble,ensembleAt,ensembleHandTarget,ensembleCamera} from '../lib/ensembleStage.mjs';
import {resolveNarrativeAction} from '../lib/narrativeActionIntent.ts';
import {applyFilmStyle,detectFilmStyleIntent} from '../lib/filmStyleIntent.ts';
const ids=['elias','mara'];
const opt={fullClipMode:false,offlineOnly:true,generateImages:false,styles:['3d-cgi'],styleSource:'explicit',excludedStyles:[]};
const scene=(id,videoPrompt,extra={})=>({id,videoPrompt,durationSec:10,characterIds:ids,imagePrompt:'Actors',speechTurns:[{speakerId:'mara',text:'Hi'},{speakerId:'elias',text:'Hallo'}],audioDataUrl:'original-voice',subtitleText:'Text',...extra});
const phrases=['Elias and Mara walk toward each other and touch hands.','Elias und Mara gehen aufeinander zu und berühren sich an den Händen.','Elias and Mara step back from each other.','Elias und Mara treten voneinander zurück.'];

test('actual autonomous storyboard routing selects contact and retreat for new local and model-backed drafts',()=>{
 for(const model of [false,true]){
  const original=phrases.map((text,i)=>scene('s'+i,text));
  const input=model?original.map(s=>applyFilmStyle(s,detectFilmStyleIntent('3D-Animation'))):original;
  const options={...opt,offlineOnly:!model,newModelDraft:model};
  const result=prepareLocalStoryboardTools(input,options);
  assert.equal(result.counts['ensemble-3d'],4);
  for(const [i,s] of result.scenes.entries()){
   assert.deepEqual({...s,videoPrompt:input[i].videoPrompt},input[i]);
   const plan=compileEnsemble(s.videoPrompt,s.characterIds,resolveNarrativeAction(s.videoPrompt));
   assert.equal(plan.blocking,i<2?'handkontakt':'trennung');
   assert.deepEqual(plan.roles.map(r=>r.id),ids);
   for(const p of [0,.15,.3,.45,.6,1]){
    const actors=ensembleAt(plan,p,s.durationSec);assert.ok(actors.every(a=>a.feet.length===2));
    const camera=ensembleCamera(actors,{speakerId:'mara',focus:1,amplitude:.7});assert.ok([...camera.eye,...camera.target].every(Number.isFinite));
   }
  }
  assert.equal(prepareLocalStoryboardTools(result.scenes,options).scenes,result.scenes);
 }
});
test('strict neural path, existing media, incompatible styles, conflicting requests and unidentified speakers remain unchanged',()=>{
 const input=[scene('a',phrases[0])];
 for(const delta of [{fullClipMode:true},{generateImages:true},{styles:['cartoon']},{styles:['3d-cgi','cartoon']},{styleSource:'model'},{excludedStyles:['3d-cgi']},{offlineOnly:false,newModelDraft:false}])assert.equal(prepareLocalStoryboardTools(input,{...opt,...delta}).scenes,input);
 const invalid=[scene('a',phrases[0],{videoUrl:'archive'}),scene('b',phrases[0],{imageUrl:'image'}),scene('c',phrases[0],{speechTurns:[{speakerId:'unknown',text:'Hi'}]}),scene('d','They do not touch hands.'),scene('e','They approach each other and touch hands and hug.'),scene('f','They touch hands.'),scene('g','They step back from each other and walk toward each other.'),scene('h',phrases[0]+' Raumweg: diagonal.'),scene('i',phrases[0],{characterIds:['elias','elias']})];
 assert.equal(prepareLocalStoryboardTools(invalid,opt).scenes,invalid);
});
test('120-scene/1200-second mixed local draft has full action selection without retiming, archive writes or media calls',()=>{
 const input=Array.from({length:120},(_,i)=>scene('s'+i,phrases[i%4]));
 const result=prepareLocalStoryboardTools(input,opt);
 assert.equal(result.counts['ensemble-3d'],120);assert.equal(result.scenes.reduce((n,s)=>n+s.durationSec,0),1200);
 for(const [i,s] of result.scenes.entries())assert.deepEqual({...s,videoPrompt:input[i].videoPrompt},input[i]);
});
