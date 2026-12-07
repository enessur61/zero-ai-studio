import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineRoleDirection, emptyOfflineRoleBeat, resolveOfflineRoleScene } from '../server/offlineRoleDirection.ts';
import { sceneSpeechText } from '../lib/sceneSpeech.ts';
import { prepareLocalStoryboardTools } from '../src/zero/intelligence/storyboardTool.ts';
import { compileEnsemble, ensembleAt } from '../lib/ensembleStage.mjs';
import { resolveNarrativeAction } from '../lib/narrativeActionIntent.ts';
const cast = [{id:'elias',name:'Elias'},{id:'mara',name:'Mara'},{id:'ada',name:'Ada'}];
const parse=createOfflineRoleDirection(cast,true);
const makeBeat=(clauses:string[])=>{const b=emptyOfflineRoleBeat();for(const clause of clauses) assert.equal(parse(clause,b),true);return b;};
test('named roles preserve exact visible cast, ordered speech and stable IDs in actual ensemble compiler',()=>{
  const b=makeBeat(['Besetzung: [Elias, Mara]','Dialog [Mara]: Wer bist du?']);
  b.ordered.push({speakerId:'narrator',text:'Ein kurzes Schweigen.'});
  assert.equal(parse('Dialog [elias]: Ich bin hier.',b),true);
  const roles=resolveOfflineRoleScene([b]);assert.equal(roles?.kind,'dialogue');
  if(roles?.kind!=='dialogue')assert.fail('missing dialogue');
  assert.deepEqual(roles.characterIds,['elias','mara']);assert.deepEqual(roles.speechTurns.map(t=>t.speakerId),['mara','narrator','elias']);
  assert.equal(sceneSpeechText(roles),'Wer bist du? Ein kurzes Schweigen. Ich bin hier.');
  const scene={id:'s',durationSec:8,videoPrompt:'Eine sichtbare Figur spricht.',characterIds:roles.characterIds,speechTurns:roles.speechTurns};
  const result=prepareLocalStoryboardTools([scene],{fullClipMode:false,offlineOnly:true,generateImages:false,styles:['3d-cgi'],styleSource:'explicit',excludedStyles:[]});
  assert.equal(result.counts['ensemble-3d'],1);
  const plan=compileEnsemble(result.scenes[0].videoPrompt,result.scenes[0].characterIds,resolveNarrativeAction(result.scenes[0].videoPrompt));
  assert.deepEqual(ensembleAt(plan,.5).map(a=>a.id),['elias','mara']);
});
test('off-screen roles remain off screen and empty visible cast is authoritative',()=>{
  const b=makeBeat(['Besetzung: []','Dialog [Mara]: Aus dem Off.']);const roles=resolveOfflineRoleScene([b]);
  assert.deepEqual(roles?.characterIds,[]);assert.equal(roles?.kind,'dialogue');
  if(roles?.kind==='dialogue')assert.equal(roles.visibleSpeech,false);
});
test('unknown and ambiguous labels, duplicate casts and disabled role mode fail closed',()=>{
  for(const cue of ['Besetzung: [Elias, Elias]','Besetzung: [Unbekannt]','Dialog [Unbekannt]: Hallo','Besetzung: [Elias,]','Dialog [Elias]: '])assert.throws(()=>parse(cue,emptyOfflineRoleBeat()));
  const duplicate=createOfflineRoleDirection([...cast,{id:'mara2',name:'Mara'}],true);
  assert.throws(()=>duplicate('Dialog [Mara]: Hallo',emptyOfflineRoleBeat()),/nicht eindeutig/);
  assert.throws(()=>createOfflineRoleDirection(cast,false)('Dialog [Mara]: Hallo',emptyOfflineRoleBeat()),/Rollen-Dialoge/);
  const b=makeBeat(['Besetzung: [Elias]']);assert.throws(()=>parse('Besetzung: [Mara]',b),/doppelte/);
});
test('conflicting merged cast and missing explicit visibility never fabricate a dialogue stage',()=>{
  assert.throws(()=>resolveOfflineRoleScene([makeBeat(['Besetzung: [Elias]']),makeBeat(['Besetzung: [Mara]'])]),/Unterschiedliche/);
  assert.throws(()=>resolveOfflineRoleScene([makeBeat(['Dialog [Mara]: Hallo'])]),/ausdrückliche Besetzung/);
  const b=makeBeat(['Besetzung: [Elias]','Dialog [Elias]: Hallo']);b.ordered.push({speakerId:null,text:'Unbekannt'});
  assert.throws(()=>resolveOfflineRoleScene([b]),/unbenannte/);
  const legacy=emptyOfflineRoleBeat();legacy.ordered.push({speakerId:null,text:'Alt'});assert.equal(resolveOfflineRoleScene([legacy]),undefined);
});
test('existing speech limits apply without truncation and ordinary legacy clauses are not consumed',()=>{
  const b=makeBeat(['Besetzung: [Elias]','Dialog [Elias]: '+ 'x'.repeat(421)]);
  assert.throws(()=>resolveOfflineRoleScene([b]),/Zeichenlimit/);
  const many=makeBeat(['Besetzung: [Elias]',...Array.from({length:13},()=> 'Dialog [Elias]: Kurz.')]);assert.throws(()=>resolveOfflineRoleScene([many]),/Zeichenlimit/);
  for(const cue of ['Dialog: Hallo','Erzähler: Text','Elias öffnet die Tür.','Besetzung: unbekannt'])assert.equal(parse(cue,emptyOfflineRoleBeat()),false);
});
