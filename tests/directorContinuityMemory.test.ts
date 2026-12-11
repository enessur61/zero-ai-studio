import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serializeDirectorHandoff, focusedStoryboardGuidance, planSeriesProductionCast } from '../server/directorContinuityMemory.ts';
import type { CharacterProfile, StudioProject } from '../src/types/zero.ts';
const scene = (i: number, patch = {}) => ({title:`Scene ${i}`,location:'Station',timeOfDay:'Night',videoPrompt:`A clue ${i} is found`,imagePrompt:'Dark coat and red scarf',narrationText:`Clue ${i}`,characterIds:['elias'], ...patch});
const base = {title:'Film', story:'Original brief', previous:{title:'Scene 120'}};
const profile = (id: string, patch: Partial<CharacterProfile> = {}) => ({
  id, name: id, appearance: '', faceFeatures: '', clothing: '', ...patch,
} as CharacterProfile);
const episode = (...scenes: ReturnType<typeof scene>[]) => ({ scenes: scenes as StudioProject['scenes'] });

test('series continuation retains earlier visible identities outside the default roster', () => {
  const cast = Array.from({ length: 16 }, (_, index) => profile(`extra-${index}`));
  const known = profile('returning', { name: 'Alma Vogel', appearance: 'Grau melierte Locken', faceFeatures: 'Linke Narbe', clothing: 'Grüner Mantel' });
  const newcomer = profile('arrival', { name: 'Max Vogel', clothing: 'Blaues Hemd' });
  const result = planSeriesProductionCast([...cast, known, newcomer], [
    episode(scene(1, { characterIds: [known.id], imagePrompt: 'Weißer Schal am Bahnsteig' }),
      scene(2, { characterIds: [known.id, 'absent-profile'], imagePrompt: 'Beide in grauer Einsatzkleidung' })),
    episode(scene(1, { characterIds: [known.id], imagePrompt: 'Alter Mantel aus Folge 1' })),
  ], undefined, 'Alma Vogel begrüßt Max Vogel. Sie hat einen neuen roten Schal.');
  assert.deepEqual(result.cast.slice(0, 2).map(item => item.id), ['returning', 'arrival']);
  assert.equal(result.cast.length, 15);
  assert.match(result.context, /Grau melierte Locken|Linke Narbe/);
  assert.match(result.context, /Grüner Mantel/);
  assert.match(result.context, /"lastSoloImage":"Weißer Schal am Bahnsteig"/);
  assert.match(result.context, /Filmidee haben Vorrang/);
  assert.doesNotMatch(result.context, /Einsatzkleidung|Alter Mantel|absent-profile/);
});

test('series cast context respects exact name boundaries and excludes media addresses under a bounded budget', () => {
  const known = profile('a', { name: 'A+B', clothing: 'https://private.example/costume', faceFeatures: 'Erkennbare Narbe' });
  const others = Array.from({ length: 16 }, (_, index) => profile(`person-${index}`, { appearance: '"😀'.repeat(150), clothing: '\u0001'.repeat(100) }));
  const input = [episode(scene(1, { characterIds: [known.id], imagePrompt: 'blob:private-saved-image' }),
    ...others.map(item => scene(2, { characterIds: [item.id] })))];
  const result = planSeriesProductionCast([known, ...others], input, known, 'A+BX ist eine andere Figur');
  const data = result.context.slice(result.context.indexOf('['));
  assert.ok(data.length <= 1600);
  assert.deepEqual(JSON.parse(data)[0], { characterId: 'a', name: 'A+B', face: 'Erkennbare Narbe' });
  assert.doesNotMatch(result.context, /private/);
  assert.equal(planSeriesProductionCast([...others, known], [], undefined, 'A+BX erscheint').cast.some(item => item.id === known.id), false);
  assert.equal(planSeriesProductionCast([...others, known], [], undefined, '(A+B) erscheint').cast[0]?.id, known.id);
});
test('120-scene memory preserves opening, recent past, recurring cast and chronological order without duplicating previous',()=>{
  const shots=Array.from({length:120},(_,i)=>scene(i+1,i===47?{characterIds:['mara']}:{}));
  const result=serializeDirectorHandoff(base,shots,4000); const obj=JSON.parse(result);
  assert.deepEqual(obj.previous,base.previous);assert.equal(obj.story,base.story);
  assert.equal(obj.history.acceptedScenes,120);const rows=obj.history.earlierShots;
  assert.ok(rows.length<=8);assert.ok(rows.some(r=>r.scene===1));assert.ok(rows.some(r=>r.scene===119));
  assert.ok(rows.some(r=>r.scene===48&&r.characterIds.includes('mara')));assert.ok(rows.every(r=>r.scene<120));
  assert.deepEqual(rows.map(r=>r.scene),rows.map(r=>r.scene).sort((a,b)=>a-b));
  assert.ok(result.length<=4000);assert.equal(serializeDirectorHandoff(base,shots,4000),result);
});
test('escaped data and oversized casts respect exact serialized budget; compact records preserve old handoff',()=>{
  const escaped='\u0001\\"😀'.repeat(500); const shots=Array.from({length:120},(_,i)=>scene(i+1,{title:escaped,videoPrompt:escaped,imagePrompt:escaped,narrationText:escaped,characterIds:Array.from({length:16},(_,j)=>'c'+j+'x'.repeat(97))}));
  const original=JSON.stringify(base);
  for(const budget of [original.length,original.length+25,original.length+140,original.length+800,5499]){
    const result=serializeDirectorHandoff(base,shots,budget);assert.ok(result.length<=budget);const decoded=JSON.parse(result);assert.deepEqual(decoded.previous,base.previous);
    for(const row of decoded.history?.earlierShots??[])assert.equal(row.characterIds,undefined);
  }
  assert.equal(serializeDirectorHandoff(base,shots,original.length-1),original);
});
test('historical role speech is real spoken text without audio IDs or duplicate legacy dialogue',()=>{
  const shots=[scene(1,{narrationText:'LEGACY',dialogueText:'DUPLICATE',speechTurns:[{speakerId:'mara',text:'Ich kenne den Schlüssel.',audioAssetId:'private_take',geminiVoice:'Charon'}],characterIds:['mara']}),scene(2)];
  const s=serializeDirectorHandoff(base,shots,1000);assert.match(s,/Ich kenne den Schlüssel/);assert.doesNotMatch(s,/LEGACY|DUPLICATE|private_take|Charon/);
});
test('small or oversized accepted lists and insufficient space never alter existing handoff',()=>{
  for(const n of [0,1,121])assert.equal(serializeDirectorHandoff(base,Array.from({length:n},(_,i)=>scene(i)),1000),JSON.stringify(base));
  assert.equal(serializeDirectorHandoff(base,[scene(1),scene(2)],NaN),JSON.stringify(base));
});
test('explicit image-free storyboard style selects existing compatible tool instructions only',()=>{
  const profile={styles:['cartoon'],styleSource:'explicit',excludedStyles:[],generateImages:false};
  const two=focusedStoryboardGuidance(profile)!;const three=focusedStoryboardGuidance({...profile,styles:['3d-cgi']})!;
  assert.match(two,/Lokale 2D-Figurenregie/);assert.doesNotMatch(two,/Kameraperspektive|Ensemble-Regie|Lichtregie/);
  assert.match(three,/Kameraperspektive/);assert.match(three,/Ensemble-Regie/);assert.ok(two.length<1600&&three.length<1800);
  for(const patch of [{generateImages:true},{styleSource:'model'},{styles:['anime']},{styles:['cartoon','3d-cgi']},{excludedStyles:['cartoon']}])assert.equal(focusedStoryboardGuidance({...profile,...patch}),undefined);
});

import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';
const batchDraft=(start:number,count:number,duration:number)=>({title:'Film',logline:'Prämisse',concept:'Filmstil',story:'Anfang und Ende',screenplay:'',productionStyles:['cartoon'],scenes:Array.from({length:count},(_,i)=>({...scene(start+i),durationSec:duration/count}))});
test('actual 120-scene director reuses accepted continuity memory across 30 calls with no extra model calls',async()=>{
  let calls=0;
  const result=await generateDirectorDraftInBatches(120,1200,10,async batch=>{
    calls++;assert.equal(batch.count,4);assert.ok(batch.context.length<5500);assert.match(batch.context,/Animation:/);
    if(batch.start>1){const handoff=JSON.parse(batch.context.split('Kontext: ')[1]);assert.equal(handoff.previous.title,`Scene ${batch.start-1}`);assert.equal(handoff.history.acceptedScenes,batch.start-1);assert.ok(handoff.history.earlierShots.some(row=>row.scene===1));assert.ok(handoff.history.earlierShots.every(row=>row.scene<batch.start-1));}
    return batchDraft(batch.start,batch.count,batch.durationSec);
  });
  assert.equal(calls,30);assert.equal(result.scenes.length,120);assert.equal(result.scenes.reduce((n,s)=>n+s.durationSec,0),1200);
});
test('actual film director selects focused local 3D tool guidance and retains prior film data',async()=>{
  let calls=0;
  const result=await generateDirectorDraftInBatches(12,120,1200,async batch=>{
    calls++;assert.match(batch.context,/Lokale Raum-3D-Figurenregie/);assert.doesNotMatch(batch.context,/Motivspur:/);assert.ok(batch.context.length<5500);
    if(batch.start>1){const handoff=JSON.parse(batch.context.split('Kontext: ')[1]);assert.ok(handoff.history.earlierShots.some(row=>row.scene===1));assert.equal(handoff.previous.title,`Scene ${batch.start-1}`);}
    return batchDraft(batch.start,batch.count,batch.durationSec);
  },{styles:['3d-cgi'],styleSource:'explicit',excludedStyles:[],generateImages:false});
  assert.equal(calls,3);assert.equal(result.scenes.length,12);
});
test('actual model failure or malformed group still stops without sending unaccepted scene history',async()=>{
  const calls:number[]=[];
  await assert.rejects(generateDirectorDraftInBatches(12,120,10,async batch=>{
    calls.push(batch.start);return batchDraft(batch.start,batch.start===5?3:batch.count,batch.durationSec);
  }),/Unvollständiger Modellabschnitt/);
  assert.deepEqual(calls,[1,5]);
});
