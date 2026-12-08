import {test} from 'node:test';
import assert from 'node:assert/strict';
import { serializeDirectorHandoff } from '../server/directorContinuityMemory.ts';
import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';
import { FILM_STYLES } from '../lib/filmStyleIntent.ts';
const style = FILM_STYLES.find(s=>s.id==='anime').direction;
const shot = (i, patch={}) => ({title:`Scene ${i}`,location:'Station',timeOfDay:'Night',videoPrompt:`A clue ${i} is found`,imagePrompt:'Dark coat and red scarf',narrationText:`Clue ${i}`,characterIds:['elias'],durationSec:10,...patch});
const base = {title:'Film', story:'Original brief', previous:{title:'Scene 120'}};
const draft=(start,count)=>({title:'Film',logline:'Prämisse',concept:'Filmstil',story:'Anfang und Ende',screenplay:'',productionStyles:['anime'],scenes:Array.from({length:count},(_,i)=>shot(start+i))});
test('120-scene handoff preserves history while retaining actual solo anchors under same budget',()=>{
  const shots=Array.from({length:120},(_,i)=>shot(i+1,i===47?{characterIds:['mara'],imagePrompt:style+' Red scarf',videoPrompt:style+' Mara turns'}:i===100?{characterIds:['mara','elias'],imagePrompt:'Ensemble'}:{}));
  const output=serializeDirectorHandoff(base,shots,4000);const data=JSON.parse(output);
  assert.deepEqual(data.previous,base.previous);assert.equal(data.story,base.story);
  assert.ok(output.length<=4000);assert.equal(data.history.acceptedScenes,120);assert.ok(data.history.earlierShots.some(r=>r.scene===1));assert.ok(data.history.earlierShots.some(r=>r.scene===119));
  assert.deepEqual(data.characterAnchors,[{characterId:'mara',scene:48,imageDescription:'Red scarf'}]);
  assert.equal(serializeDirectorHandoff(base,shots,4000),output);
});
test('actual 120-scene batched director carries single-actor evidence with no extra model calls',async()=>{
  let calls=0;
  const result=await generateDirectorDraftInBatches(120,1200,10,async batch=>{
    calls++;assert.equal(batch.count,4);assert.ok(batch.context.length<5500);
    if(batch.start>4){const handoff=JSON.parse(batch.context.split('Kontext: ')[1]);assert.equal(handoff.previous.title,`Scene ${batch.start-1}`);assert.ok(handoff.characterAnchors.some(a=>a.characterId==='mara'&&a.scene===2&&a.imageDescription==='Red scarf'));assert.ok(handoff.history.earlierShots.some(row=>row.scene===1));}
    const value=draft(batch.start,batch.count);
    if(batch.start===1)Object.assign(value.scenes[1],{characterIds:['mara'],imagePrompt:style+' Red scarf'});
    return value;
  });
  assert.equal(calls,30);assert.equal(result.scenes.length,120);assert.equal(result.scenes.reduce((n,s)=>n+s.durationSec,0),1200);
});
test('definitely invalid neural motion in second group stops before third group',async()=>{
  for(const videoPrompt of [style, 'x'.repeat(2001)]){
    const calls=[];
    await assert.rejects(generateDirectorDraftInBatches(12,120,10,async batch=>{
      calls.push(batch.start);const value=draft(batch.start,batch.count);if(batch.start===5)value.scenes[0].videoPrompt=videoPrompt;return value;
    }),/Unvollständiger Modellabschnitt 5–8:.*(?:Bewegungsanweisung|Promptlimit)/);
    assert.deepEqual(calls,[1,5]);
  }
});
test('local storyboards still allow static shots and strict text-only motion remains available',async()=>{
  for(const max of [10,1200]){
    const result=await generateDirectorDraftInBatches(4,40,max,async batch=>{
      const value=draft(batch.start,batch.count);Object.assign(value.scenes[0],{imagePrompt:'',videoPrompt:max===10?'Subject turns':' '});return value;
    });assert.equal(result.scenes.length,4);
  }
});
test('extreme escaping and tight budgets do not exceed baseline budget',()=>{
  const text='\u0001\\"😀'.repeat(500);const shots=Array.from({length:120},(_,i)=>shot(i+1,{title:text,videoPrompt:text,imagePrompt:text,narrationText:text,characterIds:['id'+i]}));
  for(const budget of [JSON.stringify(base).length,200,500,900,1200,3000,5499]){
    const result=serializeDirectorHandoff(base,shots,budget);assert.ok(result.length<=budget);assert.deepEqual(JSON.parse(result).previous,base.previous);
  }
});
