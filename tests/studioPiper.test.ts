import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationCues, piperLine, piperSymbols } from '../src/zero/studio/piperPronunciation.mjs';
import { encodePiperTake, readPiperTake, piperTakeFromUrl, PIPER_ROLE_MODEL } from '../src/zero/studio/piperTake.mjs';
import { planLocalCast, readLocalCast, matchesLocalRoleTake } from '../src/zero/memory/localCast.ts';
import { admitLocalRecording, validateLocalCastScenes } from '../server/localCastArchive.ts';
import { planPiperTake, selectedPiperSpeaker, studioPiperReady, recordPiperRole, registerStudioPiper } from '../server/studioPiper.ts';
import { prepareLocalCast } from '../lib/localCastProduction.ts';
import type { StudioProject, ProjectAsset } from '../src/types/zero.ts';

const cast=[{id:'a',name:'Jaro',voiceName:'Puck'}, {id:'b',name:'Mia',voiceName:'Kore'}] as const;
const turn={speakerId:'a',text:'Bleib im Licht!',performance:'actor-urgent'} as const;
const body={type:'audio',studioVoice:{sceneId:'s',turnIndex:0},expectedVersion:7};
function fresh() {
  return {
    id:'test',version:7,ownerId:'owner',title:'Am Meer',directorMode:'storyboard',directorVoice:'local',
    genre:'Drama',targetDurationSec:20,assets:[],characterIds:['a','b'],
    directorInput:{idea:'Dialog [Jaro]: Bleib im Licht!', localCast:planLocalCast(['a'],cast,[],'a'),
      offlineOnly:true,roleDialogue:true,generateImages:false,mixProjectMusic:false,characterId:''},
    scenes:[{id:'s',index:1,title:'Ufer',durationSec:20,characterIds:['a','b'],speechTurns:[turn,turn]}],
  } as unknown as StudioProject;
}
const pcm=Float32Array.from({length:22016},(_,i)=>.33*Math.sin(i/15));
const bytes=encodePiperTake(pcm,[[128,0],[5632,1],[21248,4],[pcm.length,0]]);
const url='data:audio/wav;base64,'+Buffer.from(bytes).toString('base64');

test('phonemes are decomposed per code point, including German ich and vowel pairs',()=>{
  const keys=['l','ɪ','c','\u0327','!',' ','b','a','p','?'];
  const map=Object.fromEntries(keys.map((k,i)=>[k,[i+3]]));
  const split=piperSymbols('Licht! Bleib?', 'l_ɪ_ç\nb_l_aɪ_p',map);
  assert.deepEqual(split.labels.filter(l=>l!=='_'),['^','l','ɪ','c','\u0327','!',' ','b','l','a','ɪ','p','?','$']);
  assert.equal(split.ids.length,split.labels.length);
  assert.throws(()=>piperSymbols('Licht!','l_ɪ_ç', {...map,c:[]}));
  for (const text of ['[[Sonderbefehl]]','x\0y','   ','!','s'.repeat(421)]) assert.equal(piperLine(text),false);
  assert.ok(piperLine('Wirklich?'));
});
test('same-inference durations share the blank gap without losing a half hop or the final pause',()=>{
  const labels=['^','_','m','_','a','ː','_','$'];
  const d=Float32Array.from([1,1,2,1,4,0,2,1]);
  assert.deepEqual(durationCues(labels,d,3072),[[384,0],[1152,1],[2560,4],[3072,0]]);
  assert.throws(()=>durationCues(labels,d,2816));
  d[3]=NaN;
  assert.throws(()=>durationCues(labels,d,3072));
  assert.throws(()=>durationCues(['^','_','$'],[1,2,2],1280));
});
test('the private auxiliary WAV chunk is bounded, canonical and covers exactly the PCM',()=>{
  assert.equal(piperTakeFromUrl(url)?.length,pcm.length);
  assert.ok(Math.abs(readPiperTake(bytes)!.sample(27))>.5);
  for (const offset of [1,4,20,24,40,44+2*pcm.length,bytes.length-4,bytes.length-1]) {
    const bad=bytes.slice(); bad[offset]^=255;
    assert.equal(readPiperTake(bad),undefined);
  }
  assert.equal(readPiperTake(bytes.subarray(0,-1)),undefined);
  assert.equal(piperTakeFromUrl('https://invalid.invalid'),undefined);
  for (const cues of [[[128,4]],[[100,2],[pcm.length,3]],[[pcm.length,9]],[[pcm.length,0]],[[128,3],[pcm.length,3]]]) {
    assert.throws(()=>encodePiperTake(pcm,cues as [number,number][]));
  }
  assert.throws(()=>encodePiperTake(new Float32Array(pcm.length),[[pcm.length,1]]));
});
test('one expressly named neural actor keeps the seat even through a missing episode',()=>{
  assert.equal(selectedPiperSpeaker(' jARO ',cast,[turn]),'a');
  assert.throws(()=>selectedPiperSpeaker('Jaro',[...cast,cast[0]],[turn]));
  assert.throws(()=>selectedPiperSpeaker('Mia',cast,[turn]));
  assert.throws(()=>selectedPiperSpeaker('Jaro',cast,[turn,{...turn,text:'x'.repeat(421)}]));
  const first=fresh(), absent=planLocalCast(['b','narrator'],cast,[first]);
  assert.ok(!absent.some(role=>role.voice==='thorsten'));
  const history=[{directorInput:{...first.directorInput!,localCast:absent}},first];
  assert.throws(()=>planLocalCast(['a'],cast,history));
  assert.throws(()=>planLocalCast(['b'],cast,history,'b'));
  assert.throws(()=>planLocalCast(['a','narrator'],cast,[],'narrator'));
  assert.throws(()=>readLocalCast([{speakerId:'narrator',voice:'thorsten'}]));
  assert.throws(()=>readLocalCast([{speakerId:'a',voice:'thorsten'},{speakerId:'b',voice:'thorsten'}]));
  assert.equal(planLocalCast(['b','a'],cast,history,'a').find(t=>t.speakerId==='a')?.voice,'thorsten');
});
test('the private worker defaults off and consumes only the owner’s current stored line',async()=>{
  assert.equal(studioPiperReady(),false);
  assert.equal(await registerStudioPiper('model.onnx'),false);
  await assert.rejects(recordPiperRole(turn),/nicht bereit/);
  const p=fresh(), job=planPiperTake(p,'owner',body);
  assert.deepEqual(job.turn,turn);
  assert.equal(job.fields.sourceText,turn.text);
  assert.equal(job.fields.modelId,PIPER_ROLE_MODEL);
  assert.throws(()=>planPiperTake(p,'other',body));
  for (const invalid of [{...body,url},{...body,text:'Neu'},{...body,expectedVersion:8},
    {...body,studioVoice:{...body.studioVoice,path:'model'}},...[-1,1.5,2,12,'0'].map(turnIndex=>({...body,studioVoice:{sceneId:'s',turnIndex}}))]) {
    assert.throws(()=>planPiperTake(p,'owner',invalid));
  }
  assert.throws(()=>planPiperTake({...p,status:'Exportiert'},'owner',body));
  assert.throws(()=>planPiperTake({...p,directorVoice:'gemini'},'owner',body));
  assert.notEqual(job.stamp,planPiperTake({...p,title:'Anderer Stand'},'owner',body).stamp);
});
test('record once for repeated lines, validate both links and resume from the saved WAV without a live model',async()=>{
  const p=fresh();
  let calls=0;
  const closed=async():Promise<never>=>{throw Error('Ersatzstimme');};
  const io={validate:async(value:string)=>value===url,synthesize:closed,save:closed};
  await assert.rejects(prepareLocalCast(p,io),/Thorsten/);
  const saved=await prepareLocalCast(p,{...io,recordPiper:async(sceneId,turnIndex,expectedVersion)=>{
    calls++;
    assert.deepEqual({sceneId,turnIndex,expectedVersion},{sceneId:'s',turnIndex:0,expectedVersion:7});
    const {fields}=planPiperTake(p,'owner',body);
    const upload={...fields,id:'saved',url} as ProjectAsset;
    const admission=admitLocalRecording(p,upload,7);
    assert.ok(admission.status===200 && !admission.existing);
    const asset=admission.asset;
    assert.ok(matchesLocalRoleTake(asset,turn,'thorsten'));
    assert.equal(matchesLocalRoleTake(asset,{...turn,performance:'actor-sad'}),false);
    return {asset,project:{...p,assets:[asset]}};
  }});
  assert.equal(calls,1);
  assert.deepEqual(saved.scenes[0].speechTurns?.map(t=>t.audioAssetId),['saved','saved']);
  validateLocalCastScenes(saved,saved.scenes);
  assert.equal(planPiperTake(saved,'owner',body).existing?.url,url);
  const after=await prepareLocalCast(JSON.parse(JSON.stringify(saved)),io);
  assert.deepEqual(after.scenes[0].speechTurns,saved.scenes[0].speechTurns);
  after.assets[0].audioDigest='0'.repeat(64);
  await assert.rejects(prepareLocalCast(after,io),/Prüfsumme/);
  assert.throws(()=>planPiperTake(after,'owner',body));
});
