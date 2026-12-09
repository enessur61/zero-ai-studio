import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prepareQwenCast,QWEN_ROLE_MODEL} from '../lib/zeroGpuVoice.ts';
import {CAST_VOICE_MODEL,castSpeechSignature} from '../lib/sceneSpeech.ts';

const scene=(id,text)=>({id,narrationText:'',dialogueText:text,speechTurns:[{speakerId:'mara',text}]});
const mix=scene('s1','Hallo.');
const timeline={version:1,sampleRate:8000,totalSamples:800,audioDigest:'a'.repeat(64),spans:[{speakerId:'mara',startSample:0,endSample:800}]};
const ready={...mix,audioDataUrl:'data:audio/wav;base64,YQ==',voiceover:{modelId:CAST_VOICE_MODEL,sourceText:'Hallo.',castSignature:castSpeechSignature(mix.speechTurns),castTimeline:timeline}};
const pending=scene('s2','Komm.');
function fixture(scenes,mutate){
  let project={id:'p',version:1,scenes,assets:[]};
  const trace=[];
  return {project,trace,io:{
    validateCompletedMix:async s=>{trace.push('validate:'+s.id);return true;},
    synthesize:async turn=>{trace.push('synthesize:'+turn.text);return 'data:audio/wav;base64,Yg==';},
    save:async input=>{trace.push('save:'+input.sourceText);const asset={...input,id:'take-'+project.assets.length};
      project={...project,version:project.version+1,assets:[...project.assets,asset],scenes:mutate?mutate(project.scenes):project.scenes};
      return {asset,project};}
  }};
}
test('resume preserves a validated complete mix and only generates genuinely missing role audio',async()=>{
 const f=fixture([ready,pending]);
 const p=await prepareQwenCast(f.project,()=> 'Vivian',f.io);
 assert.deepEqual(f.trace,['validate:s1','synthesize:Komm.','save:Komm.']);
 assert.equal(p.scenes[0],ready);assert.deepEqual(p.scenes[0].voiceover.castTimeline,timeline);
 assert.equal(p.scenes[0].speechTurns[0].audioAssetId,undefined);
 assert.equal(p.scenes[1].speechTurns[0].audioAssetId,'take-0');
 assert.equal(p.assets[0].modelId,QWEN_ROLE_MODEL);
});
test('new inferred tone does not alter the signature of a validated historical mix',async()=>{
 const f=fixture([ready,pending]);
 f.io.performanceForTurn=(_scene,turn)=>turn.text==='Hallo.'?'actor-quiet':'actor-urgent';
 const p=await prepareQwenCast(f.project,()=> 'Vivian',f.io);
 assert.deepEqual(f.trace,['validate:s1','synthesize:Komm.','save:Komm.']);
 assert.equal(p.scenes[0],ready);
 assert.equal(p.scenes[1].speechTurns[0].performance,'actor-urgent');
 assert.equal(p.assets[0].voiceLabel,'Qwen:Vivian:mara:actor-urgent');
});
test('without an explicit resume validator or with invalid audio the original missing-role path remains',async()=>{
 for(const mode of ['absent','invalid','stale']){
  const input=mode==='stale'?{...ready,voiceover:{...ready.voiceover,castSignature:'stale'}}:ready;
  const f=fixture([input]);
  if(mode==='absent')delete f.io.validateCompletedMix;
  if(mode==='invalid')f.io.validateCompletedMix=async()=>false;
  const p=await prepareQwenCast(f.project,()=> 'Vivian',f.io);
  assert.ok(f.trace.includes('synthesize:Hallo.'));
  assert.equal(p.scenes[0].audioDataUrl,undefined);
  assert.equal(p.scenes[0].voiceover,undefined);
 }
});
test('failed validation stops before new inference and a changed retained mix stops further role jobs',async()=>{
 const f=fixture([pending,ready]);
 f.io.validateCompletedMix=async()=>{throw Error('decode unavailable');};
 await assert.rejects(prepareQwenCast(f.project,()=> 'Vivian',f.io),/decode unavailable/);
 assert.deepEqual(f.trace,[]);
 const g=fixture([ready,pending,scene('s3','Weiter.')],scenes=>scenes.map(s=>s.id==='s1'?{...s,audioDataUrl:'data:audio/wav;base64,Yw=='}:s));
 await assert.rejects(prepareQwenCast(g.project,()=> 'Vivian',g.io),/Rollenmix wurde/);
 assert.deepEqual(g.trace,['validate:s1','synthesize:Komm.','save:Komm.']);
});
