import assert from 'node:assert/strict';
import {test} from 'node:test';
import {completeFilmVoiceovers} from '../lib/filmVoicePreparation.ts';
import {createVoiceCheckpoint,applyVoiceCheckpoint} from '../lib/voiceCheckpoint.ts';
import {sanitizeProjectScenes,sanitizeProjectSnapshots} from '../server/safeProjectAssetUrl.ts';
import {sameSceneVoice,assertPersistedSceneMedia} from '../src/zero/compiler/persistedSceneContract.ts';
import {CAST_VOICE_MODEL} from '../lib/sceneSpeech.ts';
import {renderFilmCast} from '../lib/filmCastAudio.ts';
import {decodeVerifiedCastPcm} from '../lib/castPcmDecode.mjs';
import {castFrameVoice} from '../lib/castTimeline.mjs';
import {castCaptionWindows} from '../lib/castCaptionWindows.mjs';
import {createVideoFramePlan,VIDEO_EXPORT_FPS} from '../lib/videoFramePlan.ts';
import {fitDecodedVoiceTiming,assertCompleteVoiceTiming,hasUsableVoiceSignal} from '../lib/videoAudioMix.ts';
import {inspectVoiceBuffer} from '../lib/voicePcmQuality.ts';
import {buildVideoSubtitleCues,subtitleAtFrame,videoSubtitlesToSrt} from '../lib/videoSubtitles.ts';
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

test('80-second cast WAVs retain every turn through durable resume, captions and the final film frame',async t=>{
 // Deterministic PCM fixtures exercise ZERO's real mixer and serialization.
 // They are not speech-quality, neural animation, MP4-encoder or device evidence.
 const previousReader=Object.getOwnPropertyDescriptor(globalThis,'FileReader');
 t.after(()=>previousReader?Object.defineProperty(globalThis,'FileReader',previousReader):Reflect.deleteProperty(globalThis,'FileReader'));
 class Reader {
  readAsDataURL(blob){
   blob.arrayBuffer().then(bytes=>{
    this.result='data:audio/wav;base64,'+Buffer.from(bytes).toString('base64');
    this.onload?.();
   },()=>this.onerror?.());
  }
 }
 Object.defineProperty(globalThis,'FileReader',{configurable:true,value:Reader});
 const rate=8000;
 const makeBuffer=(channels,length,sampleRate)=>{
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {numberOfChannels:channels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>data[i]};
 };
 const context={sampleRate:rate,createBuffer:makeBuffer};
 const takes=[12000,20000,20000,24160].map((length,slot)=>{
  const buffer=makeBuffer(1,length,rate);
  for(let i=0;i<length;i++)buffer.getChannelData(0)[i]=.2*Math.sin(2*Math.PI*(170+slot*40)*i/rate);
  return buffer;
 });
 const originals=takes.map(take=>take.getChannelData(0).slice());
 const scenes=Array.from({length:8},(_,index)=>{
  const turns=[
   {speakerId:'narrator',text:`Szene ${index+1} beginnt.`,audioAssetId:'take-0'},
   {speakerId:'elias',text:'Wir prüfen gemeinsam jede einzelne Aufnahme und behalten alle gesprochenen Wörter.',audioAssetId:'take-1'},
   {speakerId:'elena',text:'Die Antwort bleibt vollständig.',audioAssetId:'take-2'},
   {speakerId:'elias',text:`Ende der Szene ${index+1}.`,audioAssetId:'take-3'},
  ];
  return {...scene,id:`full-${index+1}`,index:index+1,durationSec:10,speechTurns:turns,
   dialogueText:turns.map(turn=>turn.text).join(' '),subtitleText:turns.map(turn=>turn.text).join(' ')};
 });
 const assets=takes.map((_,index)=>({id:`take-${index}`,type:'audio',url:`fixture:${index}`}));
 const stored=scenes.map(s=>({...s}));
 let mixes=0;
 const prepared=await completeFilmVoiceovers(scenes,{
  generate:async s=>{
   mixes++;
   return renderFilmCast(s.speechTurns,assets,context,async url=>takes[Number(url.split(':')[1])],
    async()=>assert.fail('linked PCM must not trigger synthesis'),id=>id);
  },
  checkpoint:async s=>{
   const index=stored.findIndex(original=>original.id===s.id);
   const checkpoint=createVoiceCheckpoint(s);
   assert.ok(checkpoint);
   stored[index]=sanitizeProjectScenes([applyVoiceCheckpoint(stored[index],JSON.parse(JSON.stringify(checkpoint)))])[0];
  },
 });
 assert.equal(prepared.voiceoversReady,8);
 assert.equal(mixes,8);
 const restored=sanitizeProjectSnapshots([{state:{scenes:stored,assets:[]}}])[0].state.scenes;
 const resumed=await completeFilmVoiceovers(restored,{
  generate:async()=>assert.fail('durable cast takes must not be regenerated'),
 });
 const fps=VIDEO_EXPORT_FPS;
 const plan=createVideoFramePlan(resumed.scenes.map(s=>s.durationSec),fps);
 assert.equal(plan.reduce((total,entry)=>total+entry.frameCount,0),80*fps);
 const captions=new Map();
 for(const [index,s] of resumed.scenes.entries()){
  assert.ok(sameSceneVoice(prepared.scenes[index],s));
  const decoded=await decodeVerifiedCastPcm(context,s.voiceover.castTimeline,s.speechTurns,s.audioDataUrl);
  assert.ok(decoded,'persisted WAV bytes and speaker clock must agree');
  assert.equal(decoded.buffer.length,80000);
  assert.equal(decoded.buffer.duration,10);
  assert.ok(inspectVoiceBuffer(decoded.buffer).peak>0.1);
  assert.ok(hasUsableVoiceSignal(decoded.buffer));
  const timing=fitDecodedVoiceTiming(decoded.buffer,80,plan[index].startSec,plan[index].durationSec);
  assertCompleteVoiceTiming(timing,true,s.title);
  assert.equal(timing.truncatedSourceSec,0);
  assert.equal(timing.playbackRate,1);
  const windows=castCaptionWindows(decoded.timeline,timing,s.speechTurns,plan[index].frameCount,fps);
  assert.ok(windows);
  assert.equal(windows.length,4);
  captions.set(index,windows);
  const activity=new Float32Array(plan[index].frameCount).fill(.5);
  const voice=frame=>castFrameVoice(decoded.timeline,timing,activity,frame,fps,s.characterIds);
  assert.equal(voice(10),undefined,'narrator must not animate a visible actor');
  assert.equal(voice(37),undefined,'a real inter-turn pause must not animate an actor');
  assert.equal(voice(60)?.speakerId,'elias');
  assert.equal(voice(130)?.speakerId,'elena');
  assert.equal(voice(239)?.turnIndex,3,'returning speaker must retain its last turn');
 }
 const cues=buildVideoSubtitleCues(resumed.scenes,plan,fps,new Map(),new Map(),captions);
 for(const [index,entries] of cues.entries()){
  const offset=index*10*fps;
  assert.equal(entries.map(cue=>cue.text).join(' '),scenes[index].subtitleText);
  assert.ok(entries.every(cue=>cue.startFrame>=offset&&cue.endFrame<=offset+10*fps&&cue.endFrame>cue.startFrame));
  assert.equal(subtitleAtFrame(entries,offset+37),'');
 }
 assert.equal(subtitleAtFrame(cues[7],80*fps-1),'Ende der Szene 8.');
 assert.equal(subtitleAtFrame(cues.flat(),80*fps),'');
 const srt=videoSubtitlesToSrt(cues,fps);
 assert.match(srt,/00:01:17,000 --> 00:01:20,000\nEnde der Szene 8\.$/u);
 assert.equal((srt.match(/Ende der Szene /gu)||[]).length,8);
 takes.forEach((take,index)=>assert.deepEqual(take.getChannelData(0),originals[index]));
 assert.equal(mixes,8);
});
