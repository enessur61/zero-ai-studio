import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { drawProceduralScene } from '../lib/proceduralMotion.ts';
import { drawNarrativeScene3d, narrativeCamera3d, narrativeDoorRig3d, projectNarrativePoint, usesNarrativeScene3d } from '../lib/narrativeScene3d.ts';

const draft = buildOfflineFilmDraft({ idea: 'PROJECT ZERO – DIE NACHRICHT', genre: 'Mystery', targetDurationSec: 80 });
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
