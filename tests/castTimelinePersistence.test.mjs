import assert from 'node:assert/strict';
import {test} from 'node:test';
import {completeFilmVoiceovers} from '../lib/filmVoicePreparation.ts';
import {createVoiceCheckpoint,applyVoiceCheckpoint} from '../lib/voiceCheckpoint.ts';
import {sanitizeProjectScenes,sanitizeProjectSnapshots} from '../server/safeProjectAssetUrl.ts';
import {sameSceneVoice,assertPersistedSceneMedia} from '../src/zero/compiler/persistedSceneContract.ts';
import {CAST_VOICE_MODEL} from '../lib/sceneSpeech.ts';
const audioDataUrl='data:audio/wav;base64,YQ==';
const speechTurns=[{speakerId:'elias',text:'Hallo?'},{speakerId:'elena',text:'Ja.'}];
const scene={id:'s1',index:1,title:'Dialog',location:'Ort',timeOfDay:'Nacht',durationSec:8,cameraMovement:'Statisch',characterIds:['elias','elena'],narrationText:'',dialogueText:'Hallo? Ja.',speechTurns,subtitleText:'Hallo? Ja.',soundCue:'',imagePrompt:'',videoPrompt:'Renderstil: Raum 3D. Ensemble: dialog.',status:'Entwurf'};
const castTimeline={version:1,sampleRate:8000,totalSamples:3360,audioDigest:'a'.repeat(64),spans:[{speakerId:'elias',startSample:0,endSample:800},{speakerId:'elena',startSample:2560,endSample:3360}]};
test('new roles mix carries exact metadata through checkpoint, sanitization, snapshot and resume',async()=>{
 let saved=scene,calls=0;
 const result=await completeFilmVoiceovers([scene],{
  generate:async()=>{calls++;return{audioDataUrl,modelUsed:CAST_VOICE_MODEL,castTimeline}},
  checkpoint:async s=>{const cp=createVoiceCheckpoint(s);assert.ok(cp);saved=sanitizeProjectScenes([applyVoiceCheckpoint(saved,JSON.parse(JSON.stringify(cp)))])[0];}
 });
 assert.equal(calls,1);assert.equal(result.voiceoversReady,1);
 assert.deepEqual(result.scenes[0].voiceover.castTimeline,castTimeline);
 assert.deepEqual(saved.voiceover.castTimeline,castTimeline);
 assert.ok(sameSceneVoice(result.scenes[0],saved));
 assert.equal(applyVoiceCheckpoint(saved,createVoiceCheckpoint(saved)),saved);
 const restored=sanitizeProjectSnapshots([{state:{scenes:[saved],assets:[]}}])[0].state.scenes[0];
 assert.deepEqual(restored.voiceover.castTimeline,castTimeline);
 assert.ok(sameSceneVoice(saved,restored));
 const resumed=await completeFilmVoiceovers([restored],{generate:async()=>{calls++;throw Error('must not regenerate')}});
 assert.equal(calls,1);assert.deepEqual(resumed.scenes[0].voiceover.castTimeline,castTimeline);
 const without={...saved,voiceover:{...saved.voiceover,castTimeline:undefined}};
 assert.equal(sameSceneVoice(saved,without),false);
 assert.throws(()=>assertPersistedSceneMedia(saved,without,true),/Stimmenidentität/);
 assert.throws(()=>applyVoiceCheckpoint(saved,{...createVoiceCheckpoint(saved),voiceover:{...saved.voiceover,castTimeline:undefined}}),/Vorhandene Aufnahme/);
});
test('malformed optional timestamps cannot alter archived audio or acquire narrator identity',async()=>{
 const {scenes:[ready]}=await completeFilmVoiceovers([scene],{generate:async()=>({audioDataUrl,modelUsed:CAST_VOICE_MODEL,castTimeline})});
 const invalid={...castTimeline,spans:[{...castTimeline.spans[0],speakerId:'narrator'},castTimeline.spans[1]]};
 const malformed={...ready,voiceover:{...ready.voiceover,castTimeline:invalid}};
 const safe=sanitizeProjectScenes([malformed])[0];
 assert.equal(safe.audioDataUrl,audioDataUrl);assert.equal(safe.voiceover.castTimeline,undefined);
 assert.equal(ready.voiceover.castTimeline.spans[0].speakerId,'elias');
 assert.throws(()=>applyVoiceCheckpoint(scene,{...createVoiceCheckpoint(ready),voiceover:malformed.voiceover}),/Sprecher-Zeitdaten/);
 const recast={...ready,speechTurns:[{speakerId:'elena',text:'Hallo?'},speechTurns[1]]};
 assert.equal(sanitizeProjectScenes([recast])[0].audioDataUrl,undefined);
 const legacy={...ready,voiceover:{...ready.voiceover,castTimeline:undefined}};
 assert.equal(sanitizeProjectScenes([legacy])[0].audioDataUrl,audioDataUrl);
 assert.ok(createVoiceCheckpoint(legacy));
});

test('resume does not silently equate corrupted speaker timing with legacy audio',async()=>{
 const {scenes:[ready]}=await completeFilmVoiceovers([scene],{generate:async()=>({audioDataUrl,modelUsed:CAST_VOICE_MODEL,castTimeline})});
 const malformed={...ready,voiceover:{...ready.voiceover,castTimeline:{...castTimeline,totalSamples:3361}}};
 const legacy={...ready,voiceover:{...ready.voiceover,castTimeline:undefined}};
 assert.equal(sameSceneVoice(malformed,legacy),false);
 assert.throws(()=>assertPersistedSceneMedia(malformed,legacy,true),/Stimmenidentit/);
 assert.throws(()=>applyVoiceCheckpoint(malformed,createVoiceCheckpoint(legacy)),/Vorhandene Aufnahme/);
 assert.equal(malformed.audioDataUrl,audioDataUrl);
});
