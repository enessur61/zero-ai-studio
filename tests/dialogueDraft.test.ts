import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dialogueDraft,dialogueRole,dialogueEdition,dialogueFolder,dialogueMovie} from '../src/zero/workspace/dialogueDraft.ts';
import {isDirectorDraftInput,safeDraftForm} from '../src/zero/memory/directorDrafts.ts';
import {prepareLocalStoryboardTools} from '../src/zero/intelligence/storyboardTool.ts';
import {harborCallFrame,paintSignalRoom} from '../src/zero/studio/signalRoom.ts';
import {hasCoastalLight} from '../src/zero/studio/coastalLight.ts';
import {lanternGiver} from '../src/zero/studio/stageLantern.ts';
import {sceneSpeechText,castSpeechSignature} from '../lib/sceneSpeech.ts';
import {buildOfflineFilmDraft} from '../server/offlineFilmDraft.ts';
import {createOfflineRoleDirection,emptyOfflineRoleBeat,resolveOfflineRoleScene} from '../server/offlineRoleDirection.ts';
import {selectedPiperSpeaker} from '../server/studioPiper.ts';
import {localRoleLabel} from '../src/zero/memory/localCast.ts';

const cast=[{id:'one',name:'Ida'},{id:'two',name:'Jaro'}];
test('only recognised series editions can change the local gallery and inline film',()=>{
  const old={folder:dialogueFolder,movie:dialogueMovie,updated:false};
  for(const meta of [null,undefined,'','//example.org/file','/studio/film','schnitt-2/','2']){
    assert.deepEqual(dialogueEdition(meta,true),old);
  }
  assert.deepEqual(dialogueEdition('schnitt-2',false),old);
  assert.deepEqual(dialogueEdition('sprechprobe-1',false),old);
  assert.deepEqual(dialogueEdition('sprechprobe-1/',true),old);
  assert.deepEqual(dialogueEdition('sprechprobe-1',true),{folder:'/assets/zero-sprechprobe-301226/',
    movie:'/assets/zero-sprechprobe-301226/Die-letzte-Schicht.mp4',updated:true});
  assert.deepEqual(dialogueEdition('schnitt-2',true),{folder:'/assets/zero-schnitt-301226/',
    movie:'/assets/zero-schnitt-301226/Die-letzte-Schicht.mp4',updated:true});
});

const film=buildOfflineFilmDraft({idea:dialogueDraft.idea,genre:dialogueDraft.genre,targetDurationSec:80,
  roleCast:cast,roleDialogue:true,localDialogueStage:true});
const scenes=prepareLocalStoryboardTools(film.scenes.map((s,i)=>({...s,id:'s'+i,characterIds:s.characterIds??[]})),
  {offlineOnly:true,localDialogueStage:true,styleSource:'unspecified',generateImages:false,fullClipMode:false,
    cast,styles:[],excludedStyles:[]}).scenes;

test('the editable original draft becomes four complete scenes, 17 ordered turns and a single recurring neural role',()=>{
  assert.ok(isDirectorDraftInput(dialogueDraft));
  const form=safeDraftForm(dialogueDraft,[],[]);
  assert.equal(form.seriesId,'');
  assert.equal(form.voiceMode,'local');
  assert.equal(form.localCast,true);
  assert.deepEqual(scenes.map(s=>s.durationSec),[20,20,20,20]);
  assert.deepEqual(scenes.map(s=>s.timeOfDay),['Nacht','Nacht','Nacht','Früher Morgen']);
  assert.deepEqual(scenes.map(s=>s.location),['Hafen am Wasser','Funkraum','Fenster zum Hafen','Küste am offenen Meer']);
  const turns=scenes.flatMap(s=>s.speechTurns??[]);
  assert.equal(turns.length,17);
  assert.equal(selectedPiperSpeaker(dialogueRole,cast,turns),'two');
  assert.equal(turns.filter(t=>t.speakerId==='two').length,7);
  const same=turns.filter(t=>t.text==='Bitte, lass das Licht noch an.');
  assert.equal(same.length,2);
  assert.equal(localRoleLabel(same[0],'thorsten'),localRoleLabel(same[1],'thorsten'));
  const roles=turns.filter(t=>t.speakerId!=='narrator');
  assert.ok(roles.every(t=>t.performance?.startsWith('actor-')));
  assert.equal(new Set(roles.map(t=>t.performance)).size,5);
  for(const s of scenes) {
    assert.equal(s.subtitleText,sceneSpeechText(s));
    assert.doesNotMatch(s.subtitleText,/\(|\)|Dialog \[|Geräusch|Erzähler:/u);
    assert.deepEqual(s.characterIds,['one','two']);
    assert.match(s.videoPrompt,/Ensemble: dialog\./);
  }
  assert.equal(lanternGiver(scenes[0].videoPrompt,20),-1);
  assert.deepEqual(scenes.map(s=>hasCoastalLight(s.videoPrompt)),[true,false,false,true]);
});

test('direction is metadata for the exact saved recording, ordinary parentheses remain spoken text',()=>{
  const read=(text:string)=>{
    const parse=createOfflineRoleDirection(cast,true), beat=emptyOfflineRoleBeat();
    parse('Besetzung: [Jaro]',beat);
    parse('Dialog [Jaro]: '+text,beat);
    const result=resolveOfflineRoleScene([beat]);
    assert.ok(result?.kind==='dialogue');
    return result.speechTurns[0];
  };
  const quiet=read('(Leise) Komm!'),urgent=read('(dringend) Komm!');
  assert.equal(quiet.text,urgent.text);
  assert.equal(quiet.performance,'actor-quiet');
  assert.equal(urgent.performance,'actor-urgent');
  assert.notEqual(castSpeechSignature([quiet]),castSpeechSignature([urgent]));
  assert.notEqual(localRoleLabel(quiet,'thorsten'),localRoleLabel(urgent,'thorsten'));
  assert.equal(read('(nachlassend) Komm!').performance,'actor-release');
  assert.equal(read('(Wirklich?) Nein.').text,'(Wirklich?) Nein.');
  assert.throws(()=>read('(leise)'));
  assert.throws(()=>read('(freudig) (leise) Komm!'));
});
test('the first verified audible actor turn controls the quay lights, not the narrator, text length or successive speakers',()=>{
  const s=scenes[2];
  const frames=Float32Array.from([1,1,1,.6,0,.4,0,0,.8,1,1,1,1]);
  const labels=Int16Array.from([0,0,0,1,1,1,1,-1,2,2,3,3,3]);
  const track={frames,labels};
  assert.equal(harborCallFrame(s,track,24),9);
  assert.equal(harborCallFrame({...s,location:'Flur'},track,24),undefined);
  assert.equal(harborCallFrame({...s,videoPrompt:'Die Lichter am Kai bleiben aus.'},track,24),undefined);
  assert.equal(harborCallFrame({...s,characterIds:['one']},track,24),undefined);
  frames[5]=0;
  assert.equal(harborCallFrame(s,track,24),7);
  frames[3]=0;
  assert.equal(harborCallFrame(s,track,24),undefined);
  assert.equal(harborCallFrame(s,{frames,labels:labels.slice(1)},24),undefined);
});
test('world-space windows light in sequence after the call and render identically when seeking',()=>{
  const render=(at?:number)=>{
    let lit=0;
    const gradient=()=>({addColorStop(){}});
    const ctx={fillStyle:'',beginPath(){},closePath(){},moveTo(){},lineTo(){},ellipse(){},fillRect(){},
      fill(){if(String(this.fillStyle).startsWith('rgba(255,209,111,'))lit++;},
      createLinearGradient:gradient,createRadialGradient:gradient};
    paintSignalRoom(ctx as unknown as CanvasRenderingContext2D,390,844,'harbor-window','Nacht',4,
      p=>({x:p[0]*80,y:p[1]*50,depth:p[2]}),at);
    return lit;
  };
  assert.equal(render(),0);
  assert.equal(render(-.2),0);
  assert.ok(render(.4)>0 && render(.4)<render(1.7));
  assert.equal(render(3),76);
  assert.equal(render(-.1),0);
});
