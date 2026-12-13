import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDirectorCastVoices, previousDirectorRoleAssetIds, planQwenSeriesCast, readQwenRoleVoicePlan } from '../src/zero/memory/directorCastVoices.ts';
const catalog=['Kore','Charon','Puck','Fenrir','Zephyr'];
const cast=[{id:'a',voiceName:'Charon'},{id:'b',voiceName:'Kore'},{id:'c',voiceName:'Zephyr'}];
const turn=(speakerId,geminiVoice,text='Ich bin hier.',audioAssetId)=>({speakerId,geminiVoice,text,audioAssetId});
const episode=(...speechTurns)=>({scenes:[{speechTurns}]});
const plan=(speakers,history=[],members=cast)=>planDirectorCastVoices({speakers,cast:members,history,catalog,narratorVoice:'Charon'});
const obj=p=>Object.fromEntries(p.voices);
test('new episode reserves every active actor preferred voice before filling unassigned roles',()=>{
  const p=plan(['a','b','narrator','c']);
  assert.deepEqual(obj(p),{narrator:'Charon',b:'Kore',c:'Zephyr',a:'Puck'});
  assert.deepEqual(p.shared,[]); assert.deepEqual(p.ambiguous,[]);
  assert.deepEqual(obj(plan(['c','narrator','b','a'])),obj(p));
});
test('voice identity survives a skipped episode, a changed profile and reordered speech',()=>{
  const p=plan(['a','b','narrator'],[episode(turn('b','Zephyr')),episode(turn('a','Fenrir'),turn('narrator','Puck'))]);
  assert.deepEqual(obj(p),{b:'Zephyr',a:'Fenrir',narrator:'Puck'});
});
test('latest unambiguous identity wins over older voice; absent or unrecognized voice is not an assignment',()=>{
  const p=plan(['a'],[episode(turn('a','unknown')),episode(turn('a','Zephyr')),episode(turn('a','Kore'))]);
  assert.equal(p.voices.get('a'),'Zephyr');
});
test('conflicting recent role assignments are reported and not silently replaced by older history',()=>{
  const p=plan(['a','b'],[episode(turn('a','Kore'),turn('a','Fenrir'),turn('b','Zephyr')),episode(turn('a','Puck'))]);
  assert.deepEqual(p.ambiguous,['a']); assert.equal(p.voices.has('a'),false); assert.equal(p.voices.get('b'),'Zephyr');
});
test('silent or absent actors do not consume limited voice slots; saved shared identities survive with disclosure',()=>{
  assert.deepEqual(obj(plan(['b'],[episode(turn('a','Kore'))])),{b:'Kore'});
  const p=plan(['a','b'],[episode(turn('a','Kore'),turn('b','Kore'))]);
  assert.deepEqual(obj(p),{a:'Kore',b:'Kore'}); assert.deepEqual(p.shared,[['a','b']]);
});
test('large cast discloses every shared voice, remains deterministic and never invents model voices',()=>{
  const members=Array.from({length:16},(_,i)=>({id:'role'+i,voiceName:i===0?'Fenrir':undefined}));
  const speakers=['narrator',...members.map(m=>m.id)];
  const p=plan(speakers,[],members); assert.equal(p.voices.size,17);
  assert.equal(new Set(p.voices.values()).size,5); assert.equal(p.shared.flat().length,17);
  assert.deepEqual(obj(plan([...speakers].reverse(),[],members)),obj(p));
  assert.throws(()=>plan(['unknown']),/Unbekannte Sprecherrolle/);
});
test('new 120-scene series plan retains stable cast voices across the complete 20-minute timeline',()=>{
  const scenes=Array.from({length:120},(_,i)=>({durationSec:10,speechTurns:[turn(i%2?'a':'b',undefined,'Neue Zeile '+i),turn('narrator',undefined,'Erzählung '+i)]}));
  const p=plan(scenes.flatMap(s=>s.speechTurns.map(t=>t.speakerId)),[episode(turn('a','Fenrir'))]);
  const mapped=scenes.map(s=>({...s,speechTurns:s.speechTurns.map(t=>({...t,geminiVoice:p.voices.get(t.speakerId)}))}));
  assert.equal(mapped.reduce((n,s)=>n+s.durationSec,0),1200);
  assert.equal(mapped.filter(s=>s.speechTurns[0].speakerId==='a').every(s=>s.speechTurns[0].geminiVoice==='Fenrir'),true);
  assert.equal(mapped.every((s,i)=>s.speechTurns[0].text===scenes[i].speechTurns[0].text),true);
  assert.ok(scenes.every(s=>s.speechTurns.every(t=>t.geminiVoice===undefined)));
});
test('role carryover matches exact identity, model voice, text and emotion before resolving an asset',()=>{
  const scenes=[{direction:'quiet',speechTurns:[turn('a','Kore','Hallo','quiet1'),turn('b','Kore','Hallo','foreign'),turn('a','Puck','Hallo','other-voice'),turn('a','Kore','Andere Worte','other-text')]},
    {direction:'urgent',speechTurns:[turn('a','Kore','Hallo','urgent1')]},
    {direction:'quiet',speechTurns:[turn('a','Kore','Hallo','quiet1'),turn('a',undefined,'Hallo','manual')]}];
  const find=(voice,direction)=>[...previousDirectorRoleAssetIds(scenes,turn('a',voice,'Hallo'),direction,s=>s.direction)];
  assert.deepEqual(find('Kore','quiet'),['quiet1']); assert.deepEqual(find('Kore','urgent'),['urgent1']);
  assert.deepEqual(find('Kore','sad'),[]); assert.deepEqual(find(undefined,'quiet'),['manual']);
  scenes.push({direction:'quiet',speechTurns:[turn('a','Kore','Hallo','quiet2')]});
  assert.deepEqual(find('Kore','quiet'),['quiet1','quiet2']); // caller rejects ambiguous IDs
});

const qwenAsset=(id,speakerId,voice,text='Hallo')=>({id,type:'audio',url:'data:audio/wav;base64,'+Buffer.from(id).toString('base64'),modelId:'Qwen3-TTS 0.6B ZeroGPU',sourceText:text,voiceLabel:`Qwen:${voice}:${speakerId}`});
const qwenEpisode=(...assets)=>({assets,scenes:[{speechTurns:assets.map(a=>({speakerId:a.voiceLabel.split(':')[2],text:a.sourceText,audioAssetId:a.id}))}]});
test('Qwen series casting keeps the most recent linked identity across skipped episodes and profile changes',()=>{
  const a=qwenAsset('a1','a','Vivian'), b=qwenAsset('b1','b','Vivian');
  const p=planQwenSeriesCast({speakers:['b','a','narrator'],cast,history:[{assets:[qwenAsset('unlinked','a','Ryan')],scenes:[]},qwenEpisode(b),qwenEpisode(a),qwenEpisode(qwenAsset('old','a','Ryan'))]});
  assert.deepEqual(p.assignments,[{speakerId:'narrator',voice:'Ryan'},{speakerId:'a',voice:'Vivian'},{speakerId:'b',voice:'Vivian'}]);
  assert.deepEqual(p.shared,[['a','b']]);
  assert.deepEqual([...readQwenRoleVoicePlan(p.assignments)],[['narrator','Ryan'],['a','Vivian'],['b','Vivian']]);
});
test('Qwen series casting blocks competing recent takes and conflicting aliases instead of falling back',()=>{
  const a=qwenAsset('a1','a','Vivian'),b=qwenAsset('a2','a','Ryan');
  const plan=history=>planQwenSeriesCast({speakers:['a'],cast,history});
  assert.deepEqual(plan([qwenEpisode(a,b),qwenEpisode(a)]).ambiguous,['a']);
  const corrupt=qwenEpisode(a); corrupt.assets.push({...a,id:'alias',voiceLabel:'Qwen:Ryan:a'});
  assert.deepEqual(plan([corrupt,qwenEpisode(a)]).ambiguous,['a']);
  assert.throws(()=>readQwenRoleVoicePlan([{speakerId:'a',voice:'Ryan'},{speakerId:'a',voice:'Vivian'}]),/Rollenplan/);
  assert.throws(()=>readQwenRoleVoicePlan([{speakerId:'a',voice:'unknown'}]),/Rollenplan/);
});
