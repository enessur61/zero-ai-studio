import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileDialogueVisemes,dialogueVisemeAt,automaticDialogueMouth,dialogueArticulation} from '../lib/dialogueVisemes.ts';
import {castMixSpans,castFrameVoice,createCastFitTracker} from '../lib/castTimeline.mjs';
import {castActorFrames,castActorTrack} from '../lib/castActorFrames.mjs';
import {speechMouthFrames} from '../lib/cinematicMotion.ts';
const sample=(text,p,a=1)=>dialogueVisemeAt(compileDialogueVisemes(text),p,a);
test('real PCM padding and a long breath do not consume letters or activate the narrator',()=>{
 const rate=24000,fps=24;
 const pcm=new Float32Array(96000);
 const say=(from,to)=>{for(let i=from*1000;i<to*1000;i++)pcm[i]=.32*Math.sin(i/15);};
 say(0,12);say(18,28);say(56,66);say(75,84);
 const buffer={numberOfChannels:1,sampleRate:rate,length:pcm.length,getChannelData:()=>pcm};
 const timing={playbackRate:1,durationSec:4};
 const raw=speechMouthFrames(buffer,4,1,fps,0,false);
 const turns=[{speakerId:'narrator',text:'Hi'},{speakerId:'a',text:'A. O!'},{speakerId:'b',text:'Ü'}];
 const clock={sampleRate:rate,totalSamples:96000,spans:castMixSpans(turns,[12000,60000,24000],[0,0,0])};
 const {frames,labels}=castActorTrack(clock,timing,raw,fps,['a','b'],buffer,turns);
 const tracks=turns.map(t=>compileDialogueVisemes(t.text));
 const progress=dialogueArticulation(tracks,frames,labels,fps);
 assert.ok(progress);
 assert.equal(labels[0],-1);
 assert.ok(progress[18]<.04&&progress[65]>.96);
 assert.ok(progress[75]<.07&&progress[83]>.93);
 assert.ok(progress[27]<tracks[1].breaks[0]&&progress[56]>tracks[1].breaks[0]);
 assert.equal(dialogueVisemeAt(tracks[1],progress[21],frames[21]).opening,1);
 assert.ok(dialogueVisemeAt(tracks[1],progress[61],frames[61]).width<.8);
 for(let i=0;i<96;i++){
   if(i>=18&&i<28||i>=56&&i<66||i>=75&&i<84)continue;
   assert.equal(frames[i],0);
   assert.equal(dialogueVisemeAt(tracks[1],progress[i],frames[i]).opening,0);
 }
});
test('unknown overlaps and unmatched pauses never force a clause boundary',()=>{
 const track=compileDialogueVisemes('A. A!');
 const frames=new Float32Array(24).fill(.8);
 frames.fill(0,8,12);
 const labels=new Int16Array(24);
 const anchored=dialogueArticulation([track],frames,labels,24);
 assert.ok(anchored[7]<.5&&anchored[12]>.5);
 labels[10]=-1;
 const unpaired=dialogueArticulation([track],frames,labels,24);
 assert.ok(Math.abs(unpaired[12]-.425)<.00001);
 assert.ok(Math.abs(unpaired[23]-.975)<.00001);
 assert.equal(dialogueArticulation([undefined],frames,labels,24),undefined);
 assert.equal(dialogueArticulation([track],frames,labels,0),undefined);
 assert.equal(dialogueArticulation([track],frames,labels.subarray(1),24),undefined);
 assert.equal(dialogueArticulation([track],frames,new Int16Array(24).fill(-1),24),undefined);
 assert.equal(dialogueArticulation([track],frames,new Int16Array(24).fill(1),24),undefined);
 const huge=new Float32Array(5402);
 assert.equal(dialogueArticulation([track],huge,new Int16Array(5402),24),undefined);
 frames[22]=NaN;
 assert.equal(dialogueArticulation([track],frames,labels,24),undefined);
});
test('two disjoint fitted pieces advance one line only once, without borrowing an adjacent turn',()=>{
 const clock={sampleRate:24000,totalSamples:48000,turnIndices:[0,0,1],spans:[
   {startSample:0,endSample:8000,speakerId:'a'},
   {startSample:12000,endSample:20000,speakerId:'a'},
   {startSample:20000,endSample:48000,speakerId:'a'}]};
 const pcm={numberOfChannels:1,sampleRate:24000,length:48000};
 const roles=[{speakerId:'a',text:'Aha'},{speakerId:'a',text:'Aha'}];
 const motion=castActorTrack(clock,{playbackRate:1,durationSec:2},new Float32Array(48).fill(1),24,['a'],pcm,roles);
 const progress=dialogueArticulation(roles.map(t=>compileDialogueVisemes(t.text)),motion.frames,motion.labels,24);
 assert.ok(progress[7]<.5&&progress[12]>.5&&progress[19]>.95&&progress[20]<.03);
 assert.ok(motion.frames.subarray(8,12).every(value=>value===0));
 assert.ok(motion.labels.subarray(8,12).every(value=>value===-1));
});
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
