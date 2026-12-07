import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareLocalStoryboardTools } from '../src/zero/intelligence/storyboardTool.ts';
import { compileEnsemble, ensembleAt, ensembleCamera } from '../lib/ensembleStage.mjs';
import { resolveNarrativeAction } from '../lib/narrativeActionIntent.ts';
const options = { fullClipMode: false, offlineOnly: true, generateImages: false, styles: ['cartoon'], styleSource: 'explicit', excludedStyles: [] as string[] };
const scene = (id: string, videoPrompt = 'Elias spricht.', fields = {}) => ({ id, videoPrompt, durationSec: 8, characterIds: ['elias'], subtitleText: 'Text', audioDataUrl: 'voice', ...fields });
test('new explicit offline cartoon draft selects existing joint rig and dialogue choreography without changing speech or timing', () => {
  const source = [scene('a'), scene('b','Elias geht.'), scene('c','Elias reagiert.')];
  const out = prepareLocalStoryboardTools(source, options);
  assert.deepEqual(out.counts, {'figure-2d':3,'stage-3d':0,'ensemble-3d':0});
  for (const [i, s] of out.scenes.entries()) {
    assert.equal(s.videoPrompt, `${source[i].videoPrompt} Renderstil: Figur 2D. Figurenbewegung: Gelenke. Choreografie: ${i ? 'ruhig' : 'dialog'}.`);
    assert.deepEqual({...s,videoPrompt:source[i].videoPrompt},source[i]);
    assert.equal(resolveNarrativeAction(s.videoPrompt),resolveNarrativeAction(source[i].videoPrompt));
  }
  assert.equal(prepareLocalStoryboardTools(out.scenes, options).scenes,out.scenes);
});
test('new 3D storyboard uses distinct prop action path, never overwriting contact cues', () => {
  const source = [scene('a','Elias öffnet die Tür.'),scene('b','Elias schaut auf das Handy.'),scene('c','Elias spricht.')];
  const out = prepareLocalStoryboardTools(source,{...options,styles:['3d-cgi']});
  assert.deepEqual(out.counts,{'figure-2d':0,'stage-3d':3,'ensemble-3d':0});
  assert.match(out.scenes[0].videoPrompt,/Renderstil: Raum 3D\.$/);
  assert.match(out.scenes[1].videoPrompt,/Renderstil: Raum 3D\.$/);
  assert.match(out.scenes[2].videoPrompt,/Choreografie: dialog\.$/);
  assert.equal(resolveNarrativeAction(out.scenes[0].videoPrompt),'door');
  assert.equal(resolveNarrativeAction(out.scenes[1].videoPrompt),'phone');
});
test('two visible actors receive dialogue stage only for authored on-screen roles and compatible action', () => {
  const cast=['elias','mara'];const speechTurns=[{speakerId:'mara',text:'Hallo'},{speakerId:'elias',text:'Hi'}];
  const src=[scene('a','Elias spricht.',{characterIds:cast,speechTurns}),scene('b','Dialog.',{characterIds:cast,speechTurns}),scene('c','Elias geht.',{characterIds:cast,speechTurns}),scene('d','Dialog.',{characterIds:cast,speechTurns:[{speakerId:'narrator',text:'Text'}]}),scene('e','Dialog.',{characterIds:cast,speechTurns:[{speakerId:'foreign',text:'Text'}]}),scene('f','Dialog.',{characterIds:['elias','elias'],speechTurns})];
  const out=prepareLocalStoryboardTools(src,{...options,styles:['3d-cgi']});
  assert.equal(out.counts['ensemble-3d'],2);
  assert.match(out.scenes[0].videoPrompt,/Renderstil: Raum 3D\. Ensemble: dialog\.$/);
  assert.match(out.scenes[1].videoPrompt,/Ensemble: dialog\.$/);
  for (const item of out.scenes.slice(0,2)) {
    const plan=compileEnsemble(item.videoPrompt,item.characterIds,resolveNarrativeAction(item.videoPrompt));
    assert.equal(plan?.mode,'dialog');
    const actors=ensembleAt(plan,.5);
    assert.deepEqual(actors.map(actor=>actor.id),cast);
    assert.ok(actors.every(actor=>Number.isFinite(actor.yaw)&&Math.abs(actor.gaze)>.1));
    assert.notEqual(actors[0].x,actors[1].x);
    assert.ok(ensembleCamera(actors,{speakerId:'mara',amplitude:.7,focus:1}).eye.every(Number.isFinite));
  }
  assert.deepEqual(out.scenes.slice(2),src.slice(2));
  assert.equal(prepareLocalStoryboardTools(src,options).scenes,src);
});
test('strict, image-producing, online, ambiguous, excluded and inferred styles keep their existing paths',()=>{
  const src=[scene('a')];
  for(const delta of [{fullClipMode:true},{offlineOnly:false},{generateImages:true},{styleSource:'model'},{styleSource:'unspecified'},{styles:['cartoon','3d-cgi']},{styles:['anime']},{excludedStyles:['cartoon']}]) {
    assert.equal(prepareLocalStoryboardTools(src,{...options,...delta}).scenes,src);
  }
});
test('existing media, authored controls, incompatible styles, missing cast and invalid timing stay untouched',()=>{
  const src=[scene('a','Elias spricht.',{imageUrl:'image'}),scene('b','Elias spricht.',{videoUrl:'clip'}),scene('c','Elias spricht. Choreografie: dynamisch.'),scene('d','Elias spricht. Renderstil: Raum 3D.'),scene('e','Elias spricht. Renderstil: Figur 2D. Renderstil: Figur 2D.'),scene('f','Elias spricht.',{characterIds:[]}),scene('g','Elias spricht.',{characterIds:['narrator']}),scene('h','Elias spricht.',{durationSec:NaN}),scene('i','Landschaft.'),scene('j','Elias spricht. '+ 'x'.repeat(7750)),scene('k','Elias spricht. Mimikspur: 0:0.')];
  assert.equal(prepareLocalStoryboardTools(src,options).scenes,src);
  assert.equal(prepareLocalStoryboardTools([src[0],src[0]],options).counts['figure-2d'],0);
});
test('120-scene bound and idempotent scene prompt updates',()=>{
  const src=Array.from({length:120},(_,i)=>scene('s'+i));
  const out=prepareLocalStoryboardTools(src,options);
  assert.equal(out.counts['figure-2d'],120);
  assert.equal(prepareLocalStoryboardTools(out.scenes,options).scenes,out.scenes);
  const excess=[...src,scene('extra')];assert.equal(prepareLocalStoryboardTools(excess,options).scenes,excess);
});

test('background props and sparse timelines do not invent actor performances',()=>{
  const src=[scene('a','Leerer Flur.'),scene('b','Tür im Bild.'),scene('c','Handy auf dem Tisch.')];
  assert.equal(prepareLocalStoryboardTools(src,options).scenes,src);
  const sparse=[scene('a')];sparse.length=2;
  assert.equal(prepareLocalStoryboardTools(sparse,options).scenes,sparse);
});
