import assert from 'node:assert/strict';
import {test} from 'node:test';
import {castFrameVoice,createCastFitTracker} from '../lib/castTimeline.mjs';
import {castCaptionWindows} from '../lib/castCaptionWindows.mjs';
import {ensembleExpression,ensembleListener} from '../lib/ensembleStage.mjs';
import {buildVideoSubtitleCues,subtitleAtFrame,videoSubtitlesToSrt} from '../lib/videoSubtitles.ts';
const turns=[{speakerId:'a',text:'Ich bin hier.'},{speakerId:'b',text:'Dann komm.'},{speakerId:'a',text:'Nein.'}];
const clock={sampleRate:8000,totalSamples:24000,spans:[{speakerId:'a',startSample:0,endSample:7200},{speakerId:'b',startSample:8000,endSample:15200},{speakerId:'a',startSample:16000,endSample:24000}]};
const timing={durationSec:3,playbackRate:1};
test('turn identity survives repeated speakers and gives exact caption boundaries',()=>{
 const cues=castCaptionWindows(clock,timing,turns,150,50);
 assert.deepEqual(cues,[{startFrame:0,endFrame:45,text:turns[0].text},{startFrame:50,endFrame:95,text:turns[1].text},{startFrame:100,endFrame:150,text:turns[2].text}]);
 const f=new Float32Array(150).fill(.8),v=castFrameVoice(clock,timing,f,110,50,['a','b']);
 assert.equal(v.turnIndex,2);assert.ok(v.turnProgress>.1&&v.turnProgress<.3);
 assert.equal(castFrameVoice(clock,timing,f,47,50,['a','b']),undefined);
 assert.equal(castCaptionWindows(clock,{...timing,sourceOffsetSec:.2},turns,150,50),undefined);
 assert.equal(castCaptionWindows(clock,{...timing,durationSec:2.9},turns,150,50),undefined);
});
test('derived clock keeps each original turn; missing or reordered turns fail closed',()=>{
 const t=createCastFitTracker(clock,8000,24000,16000);
 t.write(0,0,5000,0);t.write(5000,8000,5000,0);t.write(10000,16000,6000,0);
 const d=t.finish();assert.deepEqual(d.turnIndices,[0,1,2]);
 assert.deepEqual(castCaptionWindows(d,{durationSec:2,playbackRate:1},turns,100,50).map(c=>c.text),turns.map(t=>t.text));
 assert.equal(castCaptionWindows({...d,turnIndices:[0,2,1]},{durationSec:2,playbackRate:1},turns,100,50),undefined);
 assert.equal(castCaptionWindows({...d,turnIndices:[0,1,1]},{durationSec:2,playbackRate:1},turns,100,50),undefined);
 assert.equal(castFrameVoice(d,{durationSec:2,playbackRate:1},new Float32Array(100).fill(1),80,50,['a','b']).turnIndex,2);
 const split={...d,spans:[{speakerId:'a',startSample:0,endSample:2000},{speakerId:'a',startSample:2300,endSample:5000},...d.spans.slice(1)],turnIndices:[0,0,1,2]};
 assert.equal(castCaptionWindows(split,{durationSec:2,playbackRate:1},turns,100,50)[0].endFrame,31);
 assert.equal(castFrameVoice(split,{durationSec:2,playbackRate:1},new Float32Array(100).fill(1),13,50,['a','b']),undefined);
 assert.equal(castCaptionWindows({...d,totalSamples:NaN},{durationSec:2,playbackRate:1},turns,100,50),undefined);
});
test('directed expression follows the turn, not inferred feelings or another actor',()=>{
 const voice={speakerId:'a',amplitude:.8,focus:1,turnProgress:.1,direction:'actor-escalating'};
 assert.ok(ensembleExpression(voice,'a')<1);
 assert.ok(ensembleExpression({...voice,turnProgress:.9},'a')>1);
 assert.equal(ensembleExpression(voice,'b'),1);
 assert.equal(ensembleExpression({...voice,focus:0},'a'),1);
 assert.equal(ensembleExpression({...voice,direction:'unknown'},'a'),1);
 assert.equal(ensembleListener({id:'a'},voice,.5),0);
 assert.ok(Math.abs(ensembleListener({id:'b'},voice,.5))>0);
 for(let i=0;i<=100;i++){const f=ensembleExpression({...voice,turnProgress:i/100},'a');assert.ok(f>=.55&&f<=1.35);}
});
test('existing subtitle and SRT builders share turn windows and preserve custom text',()=>{
 const text=turns.map(t=>t.text).join(' '),scenes=[{subtitleText:'Intro'},{subtitleText:text,speechTurns:turns}],framePlan=[{frameCount:50},{frameCount:150}];
 const windows=castCaptionWindows(clock,timing,turns,150,50),map=new Map([[1,windows]]);
 const cues=buildVideoSubtitleCues(scenes,framePlan,50,new Map(),new Map(),map);
 assert.deepEqual(cues[1],windows.map(c=>({...c,startFrame:c.startFrame+50,endFrame:c.endFrame+50})));
 assert.equal(subtitleAtFrame(cues[1],97),'');assert.equal(subtitleAtFrame(cues[1],100),'Dann komm.');
 assert.ok(videoSubtitlesToSrt(cues,50).includes('00:00:02,000 --> 00:00:02,900\nDann komm.'));
 const custom=[scenes[0],{...scenes[1],subtitleText:'Eigener Untertitel.'}];
 assert.deepEqual(buildVideoSubtitleCues(custom,framePlan,50,new Map(),new Map(),map),buildVideoSubtitleCues(custom,framePlan,50));
 const long='Ein langer deutscher Text wird in mehrere lesbare Untertitel aufgeteilt ohne irgendein Wort zu verlieren.';
 const extended=[{...turns[0],text:long},...turns.slice(1)],ext=castCaptionWindows(clock,timing,extended,150,50);
 const [pages]=buildVideoSubtitleCues([{speechTurns:extended,subtitleText:extended.map(t=>t.text).join(' ')}],[{frameCount:150}],50,new Map(),new Map(),new Map([[0,ext]]));
 assert.equal(pages.map(c=>c.text).join(' '),extended.map(t=>t.text).join(' '));
 assert.ok(pages.filter(c=>c.startFrame<45).length>1);
 assert.ok(pages.every(c=>c.endFrame<=45||c.startFrame>=50));
});
