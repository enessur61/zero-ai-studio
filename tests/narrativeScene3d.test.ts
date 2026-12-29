import { compileEnsemble, ensembleAt, stageCharacterLook } from '../lib/ensembleStage.mjs';
import { authoredTimeOfDay, exteriorForLocation, signalRoomForLocation } from '../lib/stageLocation.ts';
import { dialogueCamera, dialogueShots, dialogueShotAt } from '../src/zero/studio/dialogueCamera.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { drawProceduralScene } from '../lib/proceduralMotion.ts';
import { drawNarrativeScene3d, narrativeCamera3d, narrativeDoorRig3d, projectNarrativePoint, usesNarrativeScene3d } from '../lib/narrativeScene3d.ts';

const draft = buildOfflineFilmDraft({ idea: 'PROJECT ZERO – DIE NACHRICHT', genre: 'Mystery', targetDurationSec: 80 });

test('action selects interiors and daylight independently of speech or outside references', () => {
  const idea=[
    'In der Schalterhalle wartet Aya nachts.', 'Erzähler: Morgen gehen wir in den Wald.',
    'Im alten Tonstudio spielt sie das Band ab.', 'Erzähler: Unser Schiff hat abgelegt.',
    'Am Fenster der Hafenstation steht Ben.', 'Erzähler: Auf dem Berg liegt Schnee.',
    'Am nächsten Morgen treffen sie sich auf dem Steg.', 'Erzähler: Die Nacht ist vorbei.',
  ].join('\n');
  const film=buildOfflineFilmDraft({idea,genre:'Drama',targetDurationSec:80});
  assert.deepEqual(film.scenes.map(s=>[s.location,s.timeOfDay]),[
    ['Abfahrtshalle','Nacht'],['Funkraum','Nacht'],['Fenster zum Hafen','Nacht'],['Hafen am Wasser','Früher Morgen'],
  ]);
  assert.equal(signalRoomForLocation('Im Funkhaus am Hafen leuchtet die Anzeige der Schiffsabfahrten.'),'departures');
  assert.equal(signalRoomForLocation('Im engen Funkraum knackt ein Regler.'),'radio');
  assert.equal(signalRoomForLocation('Vor dem Funkhaus am Hafen stehen beide.'),undefined);
  assert.equal(signalRoomForLocation('Wir sind nicht im Funkraum.'),undefined);
  assert.equal(exteriorForLocation('Im Funkraum am Hafen'),undefined);
  assert.equal(exteriorForLocation('Vor dem Funkhaus am Hafen'),'harbor');
  assert.equal(authoredTimeOfDay('Am Morgen treffen sie sich.'),'Früher Morgen');
  assert.equal(authoredTimeOfDay('Der erste Sonnenstrahl scheint durch das Glas.'),'Früher Morgen');
  assert.equal(authoredTimeOfDay('Morgen wird er sprechen.'),undefined);
});

test('a named viewpoint wins over distant landmarks across a change of set', () => {
  const film = buildOfflineFilmDraft({ genre:'Küstenmärchen',targetDurationSec:80,idea:[
    'Am nächsten Morgen treffen beide sich am Steg.', 'Erzähler: Es ist Zeit.',
    'Auf dem Waldweg hinter dem Hafen bleiben beide an der Weggabelung stehen.', 'Dialog: Wo ist das Meer?',
    'Im Funkraum der Station hören beide das Band.', 'Erzähler: Die Tür ist zu.',
    'An der Küste sehen beide beim Sonnenuntergang über das Meer.', 'Erzähler: Auf dem Steg brennt Licht.',
  ].join('\n') });
  assert.deepEqual(film.scenes.map(s=>s.location),['Hafen am Wasser','Dichter Wald','Funkraum','Küste am offenen Meer']);
  assert.equal(exteriorForLocation('Auf dem alten Waldweg mit Blick auf den Hafen'),'forest');
  assert.equal(exteriorForLocation('Vom Hafen aus sichtbar stehen beide im Wald.'),'forest');
  assert.equal(exteriorForLocation('Mit Blick auf den Hafen sitzen beide im dichten Wald.'),'forest');
  assert.equal(exteriorForLocation('Am Kai schauen beide in den Wald.'),'harbor');
  assert.equal(exteriorForLocation('Sie stehen nicht am Hafen, sondern in der Stadt.'),'city');
  assert.equal(exteriorForLocation('Nicht am Hafen.'),undefined);
  assert.equal(exteriorForLocation('An der Küste hinter dem Hafen'),'coast');
  assert.equal(exteriorForLocation('Im Haus am Meer'),undefined);
});

test('verified two-person coverage follows the sample clock and avoids one-frame wide shots', () => {
  const ids=['a','b'];
  const clock={sampleRate:48000,totalSamples:240000,spans:[
    {speakerId:'narrator',startSample:0,endSample:48000},
    {speakerId:'a',startSample:50000,endSample:144000},
    {speakerId:'b',startSample:148800,endSample:240000},
  ]};
  const shots=dialogueShots(clock,ids,5);
  assert.deepEqual(shots,[{actorId:'a',start:25,end:75},{actorId:'b',start:75,end:120}]);
  assert.equal(dialogueShotAt(shots,24),undefined);
  assert.equal(dialogueShotAt(shots,74)?.actorId,'a');
  assert.deepEqual(dialogueShotAt(shots,75),{actorId:'b',progress:0});
  assert.equal(dialogueShotAt(shots,119)?.progress,1);
  assert.equal(dialogueShotAt(shots,120),undefined);
  assert.deepEqual(dialogueShots({...clock,turnIndices:[0,1,2]},ids,5),[]);
  assert.deepEqual(dialogueShots(clock,['a','a'],5),[]);
  assert.deepEqual(dialogueShots(clock,['b','c'],5),[]);
  assert.deepEqual(dialogueShots(clock,ids,4),[]);
  const brief=[...clock.spans];
  brief[1]={...brief[1],endSample:80000};
  assert.deepEqual(dialogueShots({...clock,spans:brief},ids,5),[]);
  const withNarrator=[...clock.spans];
  withNarrator.splice(2,0,{speakerId:'narrator',startSample:144000,endSample:148800});
  assert.equal(dialogueShotAt(dialogueShots({...clock,spans:withNarrator},ids,5),73),undefined);
});

test('interior geometry is seekable, respects explicit staging and keeps the selected face in frame',()=>{
  const ids=['a','b'];
  const prompt='Sie spricht. Renderstil: Raum 3D. Ensemble: dialog.';
  const actors=ensembleAt(compileEnsemble(prompt,ids,'speak'),.52,20);
  for(const [width,height] of [[360,640],[640,360]]){
    const geometry=(location:string, actorId='', extra='')=>{
      const c=recorder();
      const shot=actorId?{speakerId:actorId,amplitude:0,shot:{actorId,progress:.45}}:undefined;
      assert.ok(drawNarrativeScene3d(c.ctx,width,height,.52,prompt+extra,20,location,'',0,undefined,ids,shot,'Nacht'));
      assert.equal(c.depth(),0);
      return c.coordinates;
    };
    const sets=['Abfahrtshalle','Funkraum','Fenster zum Hafen','Hafen','Flur'];
    assert.equal(new Set(sets.map(set=>JSON.stringify(geometry(set)))).size,sets.length);
    assert.deepEqual(geometry('Funkraum','a'),geometry('Funkraum','a'));
    assert.notDeepEqual(geometry('Funkraum','a'),geometry('Funkraum','b'));
    for(const cue of [' Kameraperspektive: total.',' Ohne Schnitt.',' Kameraregie: Orbit.']){
      assert.deepEqual(geometry('Funkraum','a',cue),geometry('Funkraum','',cue));
    }
    for(const actor of actors)for(const progress of [0,.5,1]){
      const shot=dialogueCamera(actors,{actorId:actor.id,progress})!;
      const camera=narrativeCamera3d(width,height,shot.eye,shot.target);
      const face=projectNarrativePoint(camera,[actor.x,1.67,actor.z])!;
      assert.ok(face.x/width>.25 && face.x/width<.75 && face.y/height>.14 && face.y/height<.6);
      assert.equal(face.x<width/2,actor.id===ids[0]);
    }
  }
});
function recorder() {
  let depth = 0;
  const coordinates: number[][] = [], messages: string[] = [];
  const gradient = () => ({ addColorStop() {} });
  const record = (...n: number[]) => { assert.ok(n.every(Number.isFinite)); coordinates.push(n); };
  const ctx = { globalAlpha: 0.6, save() { depth++; }, restore() { depth--; }, createLinearGradient: gradient, createRadialGradient: gradient,
    beginPath() {}, closePath() {}, fill() {}, stroke() {}, moveTo: record, lineTo: record, fillRect: record, strokeRect: record, ellipse: record,
    measureText(text: string) { return { width: text.length * 9 }; }, fillText(text: string, ...n: number[]) { messages.push(text); record(...n); },
  } as unknown as CanvasRenderingContext2D;
  return {ctx, coordinates, messages, depth: () => depth};
}
test('perspective projects distant objects smaller and rejects points behind the camera', () => {
  const camera = narrativeCamera3d(720,1280,[0,1,-3],[0,1,0]);
  const close=projectNarrativePoint(camera,[1,1,0])!,far=projectNarrativePoint(camera,[1,1,3])!;
  assert.ok(close.x-360>far.x-360 && close.depth<far.depth);
  assert.equal(projectNarrativePoint(camera,[0,1,-4]),null);
  assert.equal(projectNarrativePoint(camera,[0,1,0])?.x,360);
});
test('door rotates around one hinge and the actor can reach the same moving handle', () => {
  for(let i=0;i<=20;i++){
    const rig=narrativeDoorRig3d(i/20);
    assert.ok(Math.abs(Math.hypot(rig.center[0]-rig.hinge[0],rig.center[2]-rig.hinge[2])-0.51)<1e-10);
    assert.ok(Math.hypot(rig.handle[0]-rig.actorX-0.22,rig.handle[1]-1.44,rig.handle[2]-rig.actorZ)<0.8);
  }
  assert.ok(narrativeDoorRig3d(1).handle[2]<narrativeDoorRig3d(0).handle[2]);
});
test('3D remains opt-in when the pilot defaults to 2D', () => {
  assert.ok(draft.scenes.every(s=>!usesNarrativeScene3d(s.videoPrompt)));
  assert.equal(usesNarrativeScene3d('Elias liest sein Handy.'),false);
  assert.equal(usesNarrativeScene3d('Renderstil: Raum 3D. Elias liest sein Handy.'),true);
  const c=recorder();
  assert.equal(drawNarrativeScene3d(c.ctx,720,1280,0.2,'Elias liest sein Handy.'),false);
  assert.equal(c.coordinates.length,0);
});
test('the eight pilot shots with an explicit 3D style render finite moving projected geometry and preserve Canvas state', () => {
  for (const [i,s] of draft.scenes.entries()) {
    const c=recorder();
    const videoPrompt=s.videoPrompt.replace('Renderstil: Figur 2D.','Renderstil: Raum 3D.');
    const draw=(progress:number)=>drawProceduralScene({ctx:c.ctx,width:720,height:1280,progress,title:s.title,location:s.location,timeOfDay:s.timeOfDay,sceneContext:s.imagePrompt+' '+videoPrompt,sceneIndex:i,durationSec:s.durationSec,actionContext:videoPrompt,sceneText:s.subtitleText});
    draw(.03);const first=JSON.stringify(c.coordinates);c.coordinates.length=0;draw(.32);
    assert.ok(c.coordinates.length>400);assert.notEqual(JSON.stringify(c.coordinates),first);
    assert.equal(c.depth(),0);assert.equal(c.ctx.globalAlpha,0.6);
    if(i===0)assert.ok(c.messages.includes('NEUE NACHRICHT')&&c.messages.join(' ').includes('Du hast mich gestern getötet.'));
  }
});

test('exterior sets, keyed wardrobe and sight lines survive dialogue order, seeking and different aspect ratios', () => {
  const ids = ['char-102','char-106'];
  const look = stageCharacterLook(ids[0]);
  assert.deepEqual(stageCharacterLook(ids.slice().reverse()[1]),look);
  assert.notEqual(look.jacket,stageCharacterLook(ids[1]).jacket);
  assert.equal(exteriorForLocation('Flughafen'),undefined);
  assert.equal(exteriorForLocation('Im Haus am Meer'),undefined);
  assert.equal(exteriorForLocation('Holzsteg'),'harbor');
  assert.equal(exteriorForLocation('Dichter Wald'),'forest');
  for(const [width,height] of [[360,640],[640,360]]){
    const geometry = (location:string, text='Die Stadt am Meer', time='Tag', camera='Zoom-In', progress=.85) => {
      const c=recorder();
      const prompt = 'Sie spricht. '+camera+'. Renderstil: Raum 3D. Ensemble: dialog.';
      assert.ok(drawNarrativeScene3d(c.ctx,width,height,progress,prompt,8,location,text,0,undefined,ids,undefined,time));
      assert.equal(c.depth(),0);assert.equal(c.ctx.globalAlpha,.6);
      return c.coordinates;
    };
    const frames=['Hafen','Küste','Wald','Berge','Innenstadt','Flur'].map(place=>JSON.stringify(geometry(place)));
    assert.equal(new Set(frames).size,6);
    assert.deepEqual(geometry('Flur'),geometry('Flur','Im Wald'));
    assert.deepEqual(geometry('Kai'),geometry('Kai'));
    const sunset=geometry('Küste','','Dämmerung','Statisch',.53);
    assert.notDeepEqual(sunset,geometry('Küste','','Dämmerung','Statisch',.19));
    assert.deepEqual(sunset,geometry('Küste','','Dämmerung','Statisch',.53));
    assert.notDeepEqual(geometry('Kai'),geometry('Kai','','Nacht'));
    assert.notDeepEqual(geometry('Kai'),geometry('Kai','','Tag','Zoom-Out'));
  }
});
