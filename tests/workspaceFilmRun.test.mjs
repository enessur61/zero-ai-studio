import {test} from 'node:test';
import { DATA_FILM_EXAMPLE } from '../lib/dataFilm.mjs';
import { prepareLocalFilmExample } from '../src/zero/workspace/workspaceFilmRun.ts';
import assert from 'node:assert/strict';
import {prepareWorkspaceFilmRun,matchingWorkspaceSeries,assertNewWorkspaceEpisode,prepareWorkspaceFilmResume,assertWorkspaceFilmResumeUnchanged,canResumeWorkspaceFilm,appendFilmProgress,reduceFilmProgress,emptyFilmProgress} from '../src/zero/workspace/workspaceFilmRun.ts';
const characters=[{id:'e',name:'Elias'},{id:'m',name:'Mara'},{id:'old',name:'Elena Vance'}];
test('the mobile example creates one silent local film, reuses it and refuses ambiguous or changed routes', () => {
  const { plan, projectId } = prepareLocalFilmExample([]);
  assert.equal(projectId, undefined);
  assert.equal(plan.idea, DATA_FILM_EXAMPLE);
  assert.equal(plan.targetDurationSec, 20);
  assert.equal(plan.voiceMode, 'none');
  assert.equal(plan.offlineOnly, true);
  for (const key of ['generateImages','fullClipMode','sendClipReferences','sendAudioReferences','allowOwnServerCpuMp4',
    'mixProjectMusic','autoVoice','roleDialogue','autoCloudCastConsent']) assert.equal(plan[key], false, key);
  const saved = { id: 'existing', ownerId: 'owner', genre: plan.genre, targetDurationSec: 20,
    directorMode: 'storyboard', directorVoice: 'none', directorInput: { ...plan } };
  assert.equal(prepareLocalFilmExample([saved]).projectId, saved.id);
  assert.throws(() => prepareLocalFilmExample([saved, {...saved, id: 'copy'}]));
  for (const change of [{directorVoice:'qwen'}, {directorMode:'ltx-full'}, {targetDurationSec: 21},
      {directorInput:{...plan,sendClipReferences:true}}, {directorInput:{...plan,allowOwnServerCpuMp4:true}},
      {directorInput:{...plan,generateImages:true}}]) {
    assert.throws(() => prepareLocalFilmExample([{...saved,...change}]));
  }
});
const opts={dataFilm:false,dataNarration:false,allowPublicMedia:true,characters};
const prompt='PROJECT ZERO – DER FEHLENDE TAG\nStaffel 1, Folge 1: „DER ANRUF AUS DER ZUKUNFT“\n80 Sekunden Mystery-Episode. Elias und Mara führen emotionale Dialoge.';
test('new workspace film has strict real clips, automatic cast, explicit online route and no CPU quality downgrade',()=>{const p=prepareWorkspaceFilmRun(prompt,80,opts);assert.equal(p.idea,prompt);assert.equal(p.genre,'Mystery / Science-Fiction');assert.equal(p.targetDurationSec,80);assert.equal(p.seriesTitle,'PROJECT ZERO – DER FEHLENDE TAG');assert.equal(p.fullClipMode,true);assert.equal(p.autoVoice,true);assert.equal(p.roleDialogue,true);assert.equal(p.autoCloudCastConsent,true);assert.equal(p.sendAudioReferences,true);assert.equal(p.sendClipReferences,true);assert.equal(p.generateImages,true);assert.equal(p.allowOwnServerCpuMp4,false);assert.equal(p.characterId,'');assert.equal(p.selectedSeriesId,'');});
test('public film cannot be launched without explicit consent',()=>assert.throws(()=>prepareWorkspaceFilmRun(prompt,80,{...opts,allowPublicMedia:false}),/ausdrückliche/));
test('explicit local storyboards use only the offline draft, local renderer and one bundled voice', () => {
  for (const [idea, voice] of [
    ['Lokales Storyboard: eine Reise in die Berge mit Erzähler', 'local'],
    ['Erstelle einen lokalen Storyboardfilm als Stummfilm', 'none'],
    ['Ein Film als Storyboard, ohne externe KI und ohne Sprecherstimme', 'none'],
    ['Storyboard lokal, ohne Lippensynchronisation, keine echte neuronale Animation', 'local'],
  ]) {
    for (const allowPublicMedia of [false, true]) {
      const run = prepareWorkspaceFilmRun(idea, 80, { ...opts, allowPublicMedia });
      assert.equal(run.idea, idea);
      assert.equal(run.offlineOnly, true);
      assert.equal(run.voiceMode, voice);
      for (const key of ['generateImages', 'fullClipMode', 'sendClipReferences', 'sendAudioReferences',
        'allowOwnServerCpuMp4', 'mixProjectMusic', 'autoVoice', 'roleDialogue', 'autoCloudCastConsent']) {
        assert.equal(run[key], false, key);
      }
    }
  }
});
test('local storyboards reject incompatible requirements and never fall back to public media', () => {
  for (const requirement of [
    'neuronale Charakteranimation', 'echte KI-Videoclips', 'Lippenbewegungen sollen zur Stimme passen',
    'eine natürliche deutsche Stimme', 'emotionales Voiceover', 'zwei getrennte Rollenstimmen', 'Mehrstimmen',
    'gesprochene Dialoge', 'LTX verwenden',
  ]) {
    assert.throws(() => prepareWorkspaceFilmRun('Lokales Storyboard, mit ' + requirement, 80, opts), /Kein Filmauftrag gestartet/);
  }
  assert.throws(() => prepareWorkspaceFilmRun('Film ohne ein lokales Storyboard, ausschließlich lokal', 80, opts), /Keine externen Modelle/);
});
test('structured local data film never grants cloud, video or audio reference permission',()=>{for(const dataNarration of [false,true]){const p=prepareWorkspaceFilmRun('Datenfilm: Karte',20,{...opts,dataFilm:true,dataNarration});assert.equal(p.offlineOnly,true);assert.equal(p.fullClipMode,false);assert.equal(p.generateImages,false);assert.equal(p.sendClipReferences,false);assert.equal(p.sendAudioReferences,false);assert.equal(p.autoCloudCastConsent,false);assert.equal(p.voiceMode,dataNarration?'device':'none');assert.equal(p.autoVoice,dataNarration);}});
test('character match is exact and ignores stale characters',()=>{assert.equal(prepareWorkspaceFilmRun('Film über Elias',80,opts).characterId,'e');assert.equal(prepareWorkspaceFilmRun('Film über Eliasen',80,opts).characterId,'');assert.equal(prepareWorkspaceFilmRun('Film ohne Namen',80,opts).characterId,'');assert.equal(prepareWorkspaceFilmRun('Film über A+B',80,{...opts,characters:[{id:'x',name:'A+B'}]}).characterId,'x');});
test('series selection is explicit and never guessed from arbitrary story text',()=>{assert.equal(prepareWorkspaceFilmRun('Erstelle einen Film\nFolge 1',80,opts).seriesTitle,undefined);assert.equal(prepareWorkspaceFilmRun('Serie: Test\nEine neue Geschichte',80,opts).seriesTitle,'Test');assert.equal(prepareWorkspaceFilmRun('Film über eine Serie',80,opts).seriesTitle,undefined);});
test('archived and similarly named series are not reused; ambiguous exact matches stop',()=>{const s=[{id:'1',title:'Projekt A'},{id:'2',title:'Projekt A Neu'},{id:'3',title:'Projekt A',archivedAt:'yes'}];assert.equal(matchingWorkspaceSeries('projekt  a',s).id,'1');assert.equal(matchingWorkspaceSeries('Projekt',s),undefined);assert.throws(()=>matchingWorkspaceSeries('Projekt A',[...s,{id:'4',title:'Projekt A'}]),/Mehrere/);});
test('bad length and missing prompt stop before any media request',()=>{for(const d of [0,19,1201,80.5,NaN])assert.throws(()=>prepareWorkspaceFilmRun(prompt,d,opts));assert.throws(()=>prepareWorkspaceFilmRun('  ',80,opts));assert.throws(()=>prepareWorkspaceFilmRun('a'.repeat(30001),80,opts));});
test('explicit silent film does not grant speech or audio references',()=>{const p=prepareWorkspaceFilmRun('Stummfilm ohne Sprecherstimme',80,opts);assert.equal(p.voiceMode,'none');assert.equal(p.autoVoice,false);assert.equal(p.sendAudioReferences,false);assert.equal(p.roleDialogue,false);assert.equal(p.autoCloudCastConsent,false);});
test('actual progress observations preserve phase transitions and coalesce repeated rendering ticks',()=>{let s=emptyFilmProgress();for(const e of [{label:'Drehbuch',percent:3,stage:'script'},{label:'Stimmen',percent:30,stage:'voiceover'},{label:'Schnitt',percent:80,stage:'rendering'},{label:'Schnitt',percent:81,stage:'rendering'}])s=reduceFilmProgress(s,{type:'report',update:e});assert.deepEqual(s.events.map(e=>e.label),['Drehbuch','Stimmen','Schnitt']);assert.equal(s.events.at(-1).percent,81);assert.equal(s.progress.percent,81);});
test('functional progress updates remain pure, old run resets, no invented stages',()=>{const s=reduceFilmProgress(emptyFilmProgress(),{type:'report',update:{percent:3,label:'API prüfen'}});const n=reduceFilmProgress(s,{type:'report',update:p=>({...p,label:'Qwen nicht erreichbar'})});assert.equal(s.events.length,1);assert.equal(n.events.length,2);assert.equal(n.events[1].stage,undefined);assert.deepEqual(reduceFilmProgress(n,{type:'reset'}),emptyFilmProgress());});
test('live log is bounded and ignores invalid events',()=>{let e=[];for(let i=0;i<1000;i++)e=appendFilmProgress(e,{percent:i,label:'Szene '+i});assert.equal(e.length,60);assert.equal(e.at(-1).label,'Szene 999');assert.equal(e.at(-1).percent,100);assert.deepEqual(appendFilmProgress(e,{percent:NaN,label:'bad'}),e);assert.deepEqual(appendFilmProgress(e,{percent:10,label:''}),e);});

test('explicit local-only requirements never trigger public media',()=>{for(const text of ['Film ausschließlich lokal','Film ohne externe KI','Film ohne Cloud','Film nur offline'])assert.throws(()=>prepareWorkspaceFilmRun(text,80,opts),/Keine externen Modelle/);});
test('narration is preserved when only dialogue is excluded',()=>{const p=prepareWorkspaceFilmRun('Film ohne Dialoge mit Erzähler',80,opts);assert.equal(p.voiceMode,'device');assert.equal(p.autoVoice,true);});
test('duplicate exact film or explicitly numbered episode is rejected before launch',()=>{const projects=[{directorInput:{idea:prompt}}];assert.throws(()=>assertNewWorkspaceEpisode(prompt,projects),/bereits gespeichert/);assert.throws(()=>assertNewWorkspaceEpisode(prompt.replace('DER ANRUF AUS DER ZUKUNFT','ANDERER TITEL'),projects),/bereits gespeichert/);assert.doesNotThrow(()=>assertNewWorkspaceEpisode(prompt.replace('Folge 1','Folge 2'),projects));assert.doesNotThrow(()=>assertNewWorkspaceEpisode(prompt.replace('PROJECT ZERO','PROJECT ANDERS'),projects));assert.doesNotThrow(()=>assertNewWorkspaceEpisode('Film ohne Serie',[{}]));});
test('split headers and compact season notation target the same saved episode', () => {
  const saved = [{ directorInput: { idea: 'Serie: Projekt Null\nStaffel 02\nFolge 003: Auftakt' } }];
  const reformatted = 'Projekt Null\n\nS02E03: Neuer Titel';
  assert.equal(prepareWorkspaceFilmRun(reformatted, 80, opts).seriesTitle, 'Projekt Null');
  assert.throws(() => assertNewWorkspaceEpisode(reformatted, saved), /bereits gespeichert/);
  assert.doesNotThrow(() => assertNewWorkspaceEpisode('Serie: Projekt Null\nDie Figur erwähnt Staffel 2, Folge 3.', saved));
  assert.doesNotThrow(() => assertNewWorkspaceEpisode('Projekt Null\nS03E03: Neue Staffel', saved));
});

const savedEpisode={id:'episode-a',ownerId:'owner-a',genre:'Mystery',targetDurationSec:80,directorMode:'ltx-full',directorVoice:'qwen',directorInput:{idea:prompt,characterId:'e',offlineOnly:false,generateImages:true,roleDialogue:true,mixProjectMusic:true,sendClipReferences:true,sendAudioReferences:true,allowOwnServerCpuMp4:false}};
test('direct resume uses original exact provider and settings, no automatic recasting',()=>{const p=prepareWorkspaceFilmResume(savedEpisode,true);assert.equal(p.idea,prompt);assert.equal(p.voiceMode,'qwen');assert.equal(p.characterId,'e');assert.equal(p.autoVoice,false);assert.equal(p.autoCloudCastConsent,false);assert.equal(p.roleDialogue,true);assert.equal(p.fullClipMode,true);assert.equal(p.sendAudioReferences,true);assert.equal(p.sendClipReferences,true);assert.equal(p.allowOwnServerCpuMp4,false);assert.equal(p.seriesTitle,undefined);});
test('fresh storage may advance an episode but cannot change the confirmed Workspace run', () => {
  const confirmed = prepareWorkspaceFilmResume(savedEpisode, true);
  const recheck = change => assertWorkspaceFilmResumeUnchanged({ ...savedEpisode, ...change }, savedEpisode, confirmed);
  assert.doesNotThrow(() => recheck({ version: 4, scenes: [{ id: 'existing-scene' }] }));
  for (const change of [
    { ownerId: 'owner-b' }, { id: 'episode-b' }, { directorMode: 'storyboard' }, { directorVoice: 'gemini' },
    { directorLocalRoleFallback: true },
    { directorInput: { ...savedEpisode.directorInput, sendAudioReferences: false } },
    { directorInput: { ...savedEpisode.directorInput, allowOwnServerCpuMp4: true } },
    { directorInput: { ...savedEpisode.directorInput, idea: 'Neuer Auftrag' } },
  ]) assert.throws(() => recheck(change), /Produktionsvertrag wurde geändert/);
});
test('resume cannot silently reactivate external routes or saved CPU transfer',()=>{for(const project of [savedEpisode,{...savedEpisode,directorMode:'storyboard',directorVoice:'local',directorInput:{...savedEpisode.directorInput,offlineOnly:true,roleDialogue:false,sendClipReferences:false,sendAudioReferences:false,allowOwnServerCpuMp4:true}}])assert.throws(()=>prepareWorkspaceFilmResume(project,false),/Medienfreigabe/);});
test('strict local silent storyboard can resume without external permissions',()=>{const project={...savedEpisode,directorMode:'storyboard',directorVoice:'none',directorInput:{...savedEpisode.directorInput,offlineOnly:true,generateImages:false,roleDialogue:false,sendClipReferences:false,sendAudioReferences:false}};const p=prepareWorkspaceFilmResume(project,false);assert.equal(p.fullClipMode,false);assert.equal(p.voiceMode,'none');assert.equal(p.autoCloudCastConsent,false);assert.equal(p.sendClipReferences,false);});
test('legacy or malformed saved contracts are never silently reconstructed',()=>{for(const project of [{...savedEpisode,ownerId:undefined},{...savedEpisode,directorInput:undefined},{...savedEpisode,directorVoice:undefined},{...savedEpisode,directorMode:undefined},{...savedEpisode,targetDurationSec:1201},{...savedEpisode,directorInput:{...savedEpisode.directorInput,idea:' '}},{...savedEpisode,directorInput:{...savedEpisode.directorInput,sendClipReferences:false}},{...savedEpisode,directorInput:{...savedEpisode.directorInput,roleDialogue:'true'}}]){assert.equal(canResumeWorkspaceFilm(project),false);assert.throws(()=>prepareWorkspaceFilmResume(project,true),/Produktionsvertrag/);}assert.equal(canResumeWorkspaceFilm(undefined),false);});
test('explicit prior role fallback is preserved without cloud recasting',()=>{const project={...savedEpisode,directorVoice:'piper',directorLocalRoleFallback:true};const p=prepareWorkspaceFilmResume(project,true);assert.equal(p.roleDialogue,false);assert.equal(p.voiceMode,'piper');assert.equal(p.autoVoice,false);});
test('original explicit CPU-export setting is retained only after fresh consent',()=>{const project={...savedEpisode,directorInput:{...savedEpisode.directorInput,allowOwnServerCpuMp4:true}};assert.throws(()=>prepareWorkspaceFilmResume(project,false),/Medienfreigabe/);assert.equal(prepareWorkspaceFilmResume(project,true).allowOwnServerCpuMp4,true);assert.equal(savedEpisode.directorInput.allowOwnServerCpuMp4,false);});


test('Workspace resume cannot change or remove the confirmed scoped lip-sync contract',()=>{
  const scoped={...savedEpisode,directorInput:{...savedEpisode.directorInput,lipSyncScopeVersion:1}};
  const confirmed=prepareWorkspaceFilmResume(scoped,true);assert.equal(confirmed.lipSyncScopeVersion,1);
  assert.doesNotThrow(()=>assertWorkspaceFilmResumeUnchanged(scoped,scoped,confirmed));
  assert.throws(()=>assertWorkspaceFilmResumeUnchanged(savedEpisode,scoped,confirmed),/Produktionsvertrag wurde geändert/);
  assert.throws(()=>prepareWorkspaceFilmResume({...scoped,directorInput:{...scoped.directorInput,lipSyncScopeVersion:2}},true),/Produktionsvertrag/);
});
