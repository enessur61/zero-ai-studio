import test from 'node:test';
import assert from 'node:assert/strict';
import {availablePiperNames,dialogueNames,savedRoleSamples,seriesRoles} from '../src/zero/memory/seriesRoles.ts';
import {LOCAL_ROLE_MODEL,localRoleLabel} from '../src/zero/memory/localCast.ts';
import {castAudioDigest} from '../lib/castTimeline.mjs';
import type {StudioProject} from '../src/types/zero.ts';
import {dialogueDraft} from '../src/zero/workspace/dialogueDraft.ts';
import {audioBufferToWavBytes} from '../lib/localAudioSynth.ts';

const people=[{id:'a',name:'Ida'},{id:'b',name:'Jaro'},{id:'c',name:'Emil'}];
const series={id:'s',ownerId:'owner',projectIds:['ep2','ep1']};
function film(id:string) {
  return {id,title:id,createdAt:'2026-12-0'+id.slice(-1),ownerId:'owner',directorInput:{
    localCast:[{speakerId:'b',voice:'thorsten'},{speakerId:'a',voice:'f3'}]},
    scenes:[{speechTurns:[]}],assets:[]} as unknown as StudioProject;
}
test('a later co-star or different order cannot move the series voice',()=>{
  const a=film('ep1'),b=film('ep2');
  b.directorInput!.localCast!.reverse();
  const cast=seriesRoles(series,[b,a],people);
  const names=dialogueNames('Dialog [Emil]: Da.\nDialog [Ida]: Hallo.\nDialog [Jaro]: (leise) Bleib.\nDialog [jaro]: Ja.');
  assert.deepEqual(names,['Emil','Ida','Jaro']);
  assert.deepEqual(dialogueNames(dialogueDraft.idea),['Jaro','Ida']);
  assert.deepEqual(availablePiperNames(names,cast),['Jaro']);
  assert.deepEqual(availablePiperNames(names.slice(0,2),cast),[]);
  assert.deepEqual(availablePiperNames(names,{roles:[]}),names);
  assert.deepEqual(cast.roles[0].films.map(p=>p.id),['ep1','ep2']);
  for(const item of [a,b])item.directorInput!.localCast!.splice(item.directorInput!.localCast!.findIndex(v=>v.voice==='thorsten'),1);
  assert.deepEqual(availablePiperNames(names,seriesRoles(series,[b,a],people)),['Emil','Jaro']);
});
test('a missing, conflicting, duplicated or foreign project never exposes an audition',()=>{
  const a=film('ep1'),b=film('ep2');
  const contradictory=film('ep2');
  contradictory.directorInput!.localCast![0].speakerId='c';
  for(const list of [[a],[b,a,a],[a,{...b,ownerId:'other'}],[a,contradictory]]){
    const c=seriesRoles(series,list,people);
    assert.ok(c.issue);
    assert.deepEqual(c.roles,[]);
    assert.deepEqual(availablePiperNames(['Emil','Jaro'],c),[]);
  }
  assert.ok(seriesRoles(series,[a,b],people.slice(1)).issue);
  assert.ok(seriesRoles(series,[a,b],[people[0],{...people[1],name:'IDA'}]).issue);
});
test('a repeated line is heard only from verified links in both episodes',async()=>{
  const a=film('ep1'),b=film('ep2');
  const set=async(p:StudioProject,word:string,byte:number)=>{
    const turn={speakerId:'a',text:word,audioAssetId:'voice-'+word};
    const pcm=Float32Array.from({length:22050},(_,i)=>.3*Math.sin(byte*i/64));
    const wav=audioBufferToWavBytes({numberOfChannels:1,sampleRate:22050,length:pcm.length,getChannelData:()=>pcm});
    const url='data:audio/wav;base64,'+Buffer.from(wav).toString('base64');
    const take={id:turn.audioAssetId,sourceText:turn.text,url,voiceLabel:localRoleLabel(turn,'f3'),
      modelId:LOCAL_ROLE_MODEL,audioDigest:await castAudioDigest(url),type:'audio'};
    p.assets.push(take as StudioProject['assets'][number]);
    p.scenes[0].speechTurns!.push(turn);
  };
  await set(a,'früher',4);await set(b,'später',7);
  const role=seriesRoles(series,[a,b],people).roles.find(r=>r.speakerId==='a')!;
  const ac=new AbortController();
  assert.equal((await savedRoleSamples(role,ac.signal))?.repeated,false);
  await set(a,'Wieder',9);await set(b,'Wieder',9);
  const samples=await savedRoleSamples(role,ac.signal);
  assert.equal(samples?.repeated,true);
  assert.deepEqual(samples?.samples.map(v=>v.text),['Wieder','Wieder']);
  b.assets[1].audioDigest=a.assets[1].audioDigest='0'.repeat(64);
  assert.equal(await savedRoleSamples(role,ac.signal),undefined);
  const invalid='data:audio/wav;base64,'+Buffer.alloc(96).toString('base64');
  b.assets[1].url=a.assets[1].url=invalid;
  b.assets[1].audioDigest=a.assets[1].audioDigest=await castAudioDigest(invalid);
  assert.equal(await savedRoleSamples(role,ac.signal),undefined);
  ac.abort();
  await assert.rejects(savedRoleSamples(role,ac.signal),{name:'AbortError'});
});
