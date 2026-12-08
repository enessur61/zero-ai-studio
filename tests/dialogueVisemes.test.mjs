import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileDialogueVisemes,dialogueVisemeAt,automaticDialogueMouth} from '../lib/dialogueVisemes.ts';
import {castMixSpans,castFrameVoice,createCastFitTracker} from '../lib/castTimeline.mjs';
import {castActorFrames} from '../lib/castActorFrames.mjs';
const sample=(text,p,a=1)=>dialogueVisemeAt(compileDialogueVisemes(text),p,a);
test('German graphemes produce distinct rounded, open, spread and closed shapes',()=>{
 assert.equal(sample('M',.5).opening,0);assert.equal(sample('P',.5).opening,0);assert.equal(sample('B',.5).opening,0);
 assert.equal(sample('A',.5).opening,1);assert.ok(sample('O',.5).width<sample('I',.5).width);assert.ok(sample('Ü',.5).width<1);
 assert.notDeepEqual(sample('AU',.1),sample('AU',.9));assert.notDeepEqual(sample('SCH',.5),sample('A',.5));
});
test('all estimates obey PCM gain, silence and bounded finite values; unsupported text stays unassigned',()=>{
 for(const text of ['Wir müssen jetzt gehen!','Schön, du bist zurück.','Nein – bleib hier!','M'.repeat(420)])for(let f=0;f<=120;f++){
  const shape=sample(text,f/120,.6);assert.ok(shape.width>=.5&&shape.width<=1.4);assert.ok(shape.opening>=0&&shape.opening<=.6);
  assert.deepEqual(sample(text,f/120,0),{width:1,opening:0});
 }
 for(const text of ['','...','02:13 Uhr','你好','😃','x'.repeat(421)])assert.equal(compileDialogueVisemes(text),undefined);
 assert.equal(sample('Hallo',NaN),undefined);
});
test('authored phoneme track and other characters are never overridden',()=>{
 const mouthShape=sample('Hallo',.4),voice={speakerId:'elias',mouthShape};
 assert.equal(automaticDialogueMouth('elias','speak','Dialog.',voice),mouthShape);
 for(const [id,action,context] of [['mara','speak','Dialog.'],['elias','walk','Dialog.'],['elias','speak','Phonemspur: 0:M | 100:A.'],['elias','speak','Phonemspur: invalid.'],[undefined,'speak','Dialog.']])assert.equal(automaticDialogueMouth(id,action,context,voice),undefined);
});
test('actual cast frame clock applies each text only in its own role turn, including silence and narrator',()=>{
 const rate=8000,fps=50;
 const turns=[{speakerId:'elias',text:'M'},{speakerId:'narrator',text:'A'},{speakerId:'mara',text:'O'},{speakerId:'elias',text:'A'}];
 const spans=castMixSpans(turns,[4000,4000,4000,4000],[0,0,0,0]),clock={spans,sampleRate:rate,totalSamples:16000},timing={durationSec:2,playbackRate:1};
 const raw=new Float32Array(100).fill(.8);raw[80]=0;
 const roleFrames=castActorFrames(clock,timing,raw,fps,['elias','mara'],{numberOfChannels:1,sampleRate:rate,length:16000});
 const tracks=turns.map(t=>compileDialogueVisemes(t.text));
 for(let f=0;f<100;f++){
  const active=castFrameVoice(clock,timing,roleFrames,f,fps,['elias','mara']);
  if(f>=25&&f<50){assert.equal(active,undefined);continue;}
  const shape=dialogueVisemeAt(tracks[active.turnIndex],active.turnProgress,active.amplitude);
  const voice={...active,mouthShape:shape};
  assert.equal(automaticDialogueMouth(active.speakerId,'speak','Dialog.',voice),shape);
  assert.equal(automaticDialogueMouth(active.speakerId==='mara'?'elias':'mara','speak','Dialog.',voice),undefined);
  if(f<25||f===80)assert.equal(shape.opening,0);else assert.ok(shape.opening>0);
 }
});
test('WSOLA provenance remains tied to original turn even after disjoint labelled spans',()=>{
 const rate=8000;const timeline={sampleRate:rate,totalSamples:8000,spans:[{speakerId:'a',startSample:0,endSample:4000},{speakerId:'b',startSample:4000,endSample:8000}]};
 const track=createCastFitTracker(timeline,rate,8000,6400);track.write(0,0,3200,0);track.write(3000,4600,3400,200);const clock=track.finish();assert.ok(clock);
 const frames=new Float32Array(40).fill(1),timing={durationSec:.8,playbackRate:1};
 const b=castFrameVoice(clock,timing,frames,30,50,['a','b']);assert.equal(b.speakerId,'b');assert.equal(b.turnIndex,1);assert.equal(dialogueVisemeAt(compileDialogueVisemes('M'),b.turnProgress,b.amplitude).opening,0);
});
