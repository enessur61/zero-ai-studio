import { productionProjectIdentity } from '../src/zero/compiler/persistedSceneContract.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admitLocalRecording, findSeriesRecording, validateLocalCastScenes } from '../server/localCastArchive.ts';
import { localRoleLabel, LOCAL_ROLE_MODEL } from '../src/zero/memory/localCast.ts';
import { prepareLocalCast } from '../lib/localCastProduction.ts';
import { castAudioDigest } from '../lib/castTimeline.mjs';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { resolveLocalFilmRoles } from '../server/authoredFilmDraft.ts';
import { localSpeechSettings, planLocalCast, readLocalCast } from '../src/zero/memory/localCast.ts';
import { prepareWorkspaceFilmRun, prepareWorkspaceFilmResume, assertWorkspaceFilmResumeUnchanged } from '../src/zero/workspace/workspaceFilmRun.ts';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';

const idea = 'Produziere ein lokales Storyboard mit eSpeak-Rollen.\nBesetzung: [Ria, Bo]\nDialog [Bo]: Jetzt!';
const actors = [{id:'ria',voiceName:'Kore'}, {id:'bo',voiceName:'Puck'}] as const;
const voices = planLocalCast(['ria','bo','narrator'], actors, []);
const project = {
  id:'p', ownerId:'owner', version:1, title:'Test', directorMode:'storyboard', directorVoice:'local',
  genre:'Thriller', targetDurationSec:20, assets:[], characterIds:['ria','bo'],
  directorInput: {idea, localCast: voices, offlineOnly:true, generateImages:false, characterId:'', roleDialogue:true, mixProjectMusic:false},
  scenes: [{id:'s', index:1, title:'Start', durationSec:20, characterIds:['ria','bo'], speechTurns:[
    {speakerId:'ria',text:'Jetzt!',performance:'actor-urgent'},
    {speakerId:'bo',text:'Jetzt!'},
    {speakerId:'ria',text:'Jetzt!',performance:'actor-urgent'},
    {speakerId:'narrator',text:'Um 12:31 Uhr.'},
  ]}],
} as unknown as StudioProject;

test('explicit synthetic workspace launch and resume never enable public speech or use an implicit fallback', () => {
  const options = {dataFilm:false,dataNarration:false,allowPublicMedia:false,characters:[]};
  const run = prepareWorkspaceFilmRun(idea,20,options);
  assert.equal(run.localCast,true);
  assert.equal(run.voiceMode,'local');
  for (const flag of [run.autoVoice,run.autoCloudCastConsent,run.fullClipMode,run.sendAudioReferences,run.sendClipReferences]) assert.equal(flag,false);
  for (const suffix of [' mit natürlicher deutscher Stimme',' mit Lippensynchronisation',' als Stummfilm',' mit Voice Cloning']) {
    assert.throws(()=>prepareWorkspaceFilmRun(idea + suffix,20,options));
  }
  assert.ok(!prepareWorkspaceFilmRun('Lokales Storyboard ohne eSpeak-Rollen',20,options).localCast);
  const resumed = prepareWorkspaceFilmResume(project,false);
  assert.equal(resumed.localCast,true);
  assert.equal(resumed.autoCloudCastConsent,false);
  assert.doesNotThrow(()=>assertWorkspaceFilmResumeUnchanged(structuredClone(project),project,resumed));
  const other = structuredClone(project);
  other.directorInput!.localCast![0].voice = 'm5';
  assert.throws(()=>assertWorkspaceFilmResumeUnchanged(other,project,resumed));
  assert.throws(()=>prepareWorkspaceFilmResume({...project,directorVoice:'qwen'},true));
});

test('named actors are explicit, distinct and stable across a missing episode and reordered cast', () => {
  assert.deepEqual(resolveLocalFilmRoles('Ria steht neben Jan.',[],true).added,[]);
  const roster = resolveLocalFilmRoles(idea,[],true);
  assert.deepEqual(roster.added.map(x=>x.name),['Ria','Bo']);
  assert.equal(resolveLocalFilmRoles(idea,roster.added,true).added.length,0);
  assert.throws(()=>resolveLocalFilmRoles(idea,[],false));
  assert.throws(()=>resolveLocalFilmRoles(idea,[...roster.added,roster.added[0]],true));
  const later = planLocalCast(['bo','ria','other'], [actors[1],actors[0],{id:'other',voiceName:'Kore'}], [{},project]);
  for (const id of ['bo','ria']) assert.equal(later.find(a=>a.speakerId===id)?.voice,voices.find(a=>a.speakerId===id)?.voice);
  assert.equal(new Set(later.map(a=>a.voice)).size,3);
  assert.throws(()=>readLocalCast([...voices, voices[0]]));
  const many = Array.from({length:11},(_,i)=>({id:'role'+i,voiceName:'Kore' as const}));
  assert.throws(()=>planLocalCast(many.map(a=>a.id),many,[]),/zehn/);
  assert.equal(localSpeechSettings('f3','actor-urgent').voice,'de+f3');
  assert.ok(localSpeechSettings('f3','actor-urgent').speed > localSpeechSettings('f3','actor-quiet').speed);
});

function archive() {
  let latest = structuredClone(project);
  const requests: string[] = [];
  const io: Parameters<typeof prepareLocalCast>[1] = {
    validate: async () => true,
    synthesize: async (text,voice) => {
      requests.push(voice + '/' + text);
      return 'data:audio/wav;base64,' + Buffer.from(voice + text).toString('base64');
    },
    save: async take => {
      const asset: ProjectAsset = { ...take, id:'a'+latest.assets.length, createdAt:'now', audioDigest: await castAudioDigest(take.url) };
      latest = { ...latest, assets:[...latest.assets,asset] };
      return {asset,project:latest};
    },
  };
  return {io, requests, current:()=>latest};
}

test('recovery after interrupted upload reuses the saved take, preserves actor and cue and binds repeated text once',async () => {
  const {io,requests,current} = archive();
  const controller = new AbortController();
  await assert.rejects(prepareLocalCast(project,{...io,save: async take => {
    const saved = await io.save(take);
    controller.abort();
    return saved;
  }},controller.signal),{name:'AbortError'});
  assert.equal(current().assets.length,1);
  const prepared = await prepareLocalCast(current(),io);
  const turns = prepared.scenes[0].speechTurns!;
  assert.equal(requests.length,3);
  assert.match(requests[2],/zwölf Uhr einunddreißig/);
  assert.equal(turns[0].audioAssetId,turns[2].audioAssetId);
  assert.notEqual(turns[0].audioAssetId,turns[1].audioAssetId);
  assert.deepEqual(await prepareLocalCast(prepared,io),prepared);
  assert.equal(requests.length,3);
  assert.equal(assignMatchingVoiceAssets([{narrationText:'Jetzt!'}],prepared.assets).assigned,0);
});

test('wrong actor, bad bytes, stale save, silent recordings or missing speaker stop before any new work', async () => {
  const {io,requests} = archive();
  const prepared = await prepareLocalCast(project,io);
  for (const change of [
    (p:StudioProject)=>{ p.assets[0].url='data:audio/wav;base64,AAAA'; },
    (p:StudioProject)=>{ p.scenes[0].speechTurns![0].audioAssetId='a1'; },
    (p:StudioProject)=>{ p.scenes[0].speechTurns![1].speakerId='foreign'; },
    (p:StudioProject)=>{ p.scenes[0].speechTurns![0].performance='actor-quiet'; },
    (p:StudioProject)=>{ p.assets.push({...p.assets[0],sourceText:'Fremd'}); },
    (p:StudioProject)=>{ p.assets.push({...p.assets[0],id:'digest-alias',audioDigest:'0'.repeat(64)}); },
  ]) {
    const copy = structuredClone(prepared); change(copy);
    await assert.rejects(prepareLocalCast(copy,io));
  }
  await assert.rejects(prepareLocalCast(prepared,{...io,validate:async()=>false}),/stumm/);
  assert.equal(requests.length,3);
  await assert.rejects(prepareLocalCast(project,{...io,save:async take=>{
    const saved=await io.save(take);
    return {...saved,project:{...saved.project,version:2}};
  }}),/geändert/);
});

test('server archives only verified worker PCM, checks version, contract, aliases, mix and episode lineage', async () => {
  const turn = project.scenes[0].speechTurns![0];
  const voice = voices.find(item => item.speakerId === turn.speakerId)!.voice;
  function wav(amplitude: number) {
    const bytes = Buffer.from('524946462c00000057415645666d742010000000010001002256000044ac00000200100064617461080000000000000000000000','hex');
    bytes.writeInt16LE(amplitude,46);
    return 'data:audio/wav;base64,' + bytes.toString('base64');
  }
  const upload: ProjectAsset = { id:'a', createdAt:'now', type:'audio', title:'Beispiel',
    modelId:LOCAL_ROLE_MODEL, voiceLabel:localRoleLabel(turn,voice), sourceText:turn.text, url:wav(500) };
  const admitted = admitLocalRecording(project,upload,project.version);
  assert.equal(admitted.status,200);
  assert.ok(!admitted.existing);
  assert.equal(admitted.asset.audioDigest,await castAudioDigest(upload.url));
  assert.equal(admitLocalRecording(project,{...upload,url:wav(0)},1).status,400);
  assert.equal(admitLocalRecording(project,{...upload,sourceText:'Falscher Text'},1).status,400);
  assert.equal(admitLocalRecording(project,upload,0).status,409);
  assert.equal(admitLocalRecording({...project,directorInput:{...project.directorInput!,sendClipReferences:true}},upload,1).status,409);
  const known = {...project,assets:[admitted.asset]};
  assert.deepEqual(admitLocalRecording(known,upload,1),{...admitted,existing:true});
  assert.equal(admitLocalRecording(known,{...upload,url:wav(700)},1).status,409);
  const linked = {...project.scenes[0], speechTurns:[{...turn,audioAssetId:'a'}]};
  assert.doesNotThrow(()=>validateLocalCastScenes(known,[linked]));
  assert.throws(()=>validateLocalCastScenes(known,[{...linked,audioDataUrl:upload.url}]));
  assert.throws(()=>validateLocalCastScenes(known,[{...linked,speechTurns:[{...turn,speakerId:'bo',audioAssetId:'a'}]}]));
  const corrupt = {...known,assets:[{...admitted.asset,url:wav(700)}]};
  assert.throws(()=>validateLocalCastScenes(corrupt,[linked]));
  assert.equal(findSeriesRecording([known],turn,voice),admitted.asset);
  assert.throws(()=>findSeriesRecording([known,corrupt],turn,voice));
  const alternative = admitLocalRecording(project,{...upload,url:wav(700)},1);
  assert.equal(alternative.status,200);
  assert.throws(()=>findSeriesRecording([known,{...known,assets:[alternative.asset]}],turn,voice));
});

test('JSONB object order preserves the production contract while changed voice, role order or music permission never do', () => {
  const identity = productionProjectIdentity(project);
  const stored = structuredClone(project);
  stored.directorInput!.localCast = voices.map(({voice,speakerId})=>({voice,speakerId}));
  assert.equal(productionProjectIdentity(stored),identity);
  for (const edit of [
    (s: StudioProject)=> { s.directorInput!.localCast![0].voice = 'm4'; },
    (s: StudioProject)=> { s.directorInput!.localCast!.reverse(); },
    (s: StudioProject)=> { s.directorInput!.localScore = 1; },
    (s: StudioProject)=> { s.directorInput!.sendAudioReferences = true; },
  ]) {
    const changed = structuredClone(stored);
    edit(changed);
    assert.notEqual(productionProjectIdentity(changed),identity);
  }
  stored.directorInput!.localCast![1].voice = stored.directorInput!.localCast![0].voice;
  assert.throws(()=>productionProjectIdentity(stored),/Widersprüchliche/);
});
