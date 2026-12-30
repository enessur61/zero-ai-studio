import {test} from 'node:test';
import assert from 'node:assert/strict';
import {contrastSummary,openFindings} from '../src/zero/workspace/dialogueFindings.ts';
import type {ContrastResult} from '../src/zero/studio/dialogueContrast.ts';

const point:ContrastResult={scene:3,line:3,frame:1190,kind:'peak',wide:true,state:'unclear'};
const comparisons:ContrastResult[]=[point,{...point,kind:'pause',frame:1178},
  {...point,line:2,frame:1099,kind:'round',wide:false,state:'match'},
  {...point,line:2,frame:1128,kind:'spread',wide:false,state:'different'}];

test('the full review follows film time and keeps different roles and measurements distinct',()=>{
  const rows=openFindings({measurements:[{scene:3,line:2,side:1,frame:1104,vowel:false,matched:false},
    {scene:3,line:2,side:1,frame:1111,vowel:true,matched:true}],comparisons});
  assert.deepEqual(rows.map(t=>[t.frame,t.line,t.reason]),[[1104,2,'Unklar'],[1128,2,'Abweichung'],
    [1178,3,'Weite Einstellung'],[1190,3,'Weite Einstellung']]);
  assert.match(rows[1].expected,/breite Lippenform/);
  assert.match(rows[2].expected,/Sprechpause/);
  assert.match(rows[3].expected,/drei Bildern/);
  assert.equal(comparisons[0].frame,1190);
});
test('summary cannot count widths as verified phonemes or hide the untested lines',()=>{
  const text=contrastSummary({comparisons,partnerLines:6,contrastCount:12}).join(' ');
  for(const msg of ['1 von 6 Sprechzeilen','Sprechpausen · 0 von 1','Einzellaute dieser Stimmen bleiben ungeprüft',
    'Lippenbreite bei Thorsten · 1 von 2 passend, 0 unklar, 1 abweichend','4 von 12'])assert.ok(text.includes(msg));
  assert.deepEqual(contrastSummary({comparisons:[],partnerLines:0,contrastCount:0}),[]);
});
