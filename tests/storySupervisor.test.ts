import assert from 'node:assert/strict';
import { buildStorySupervisorReport } from '../server/storySupervisor.ts';
import { emptyContinuityState } from '../src/types/continuity.ts';
import type { CharacterProfile, StudioProject } from '../src/types/zero.ts';

const state = emptyContinuityState();
state.series.push({ id:'series', title:'Test', logline:'', genre:'Mystery', bible:'', projectIds:['ep1','ep2'], createdAt:'2026-01-01T00:00:00.000Z', updatedAt:'' });
state.events.push(
 { id:'s1',seriesId:'series',title:'Folge 1 Szene 1',description:'',occurredAt:'2026-01-01T10:00:00.000Z',sceneId:'scene-1',characterIds:['c1'],kind:'scene',createdAt:'',updatedAt:'' },
 { id:'s2',seriesId:'series',title:'Folge 2 Szene 1',description:'',occurredAt:'2026-01-02T10:00:00.000Z',sceneId:'scene-2',characterIds:['c1','c2'],kind:'scene',createdAt:'',updatedAt:'' },
 { id:'r1',seriesId:'series',title:'Identität enthüllt',description:'',occurredAt:'2026-01-02T11:00:00.000Z',characterIds:[],kind:'identity_reveal',subjectCharacterId:'c2',canonicalValue:'Mara',createdAt:'',updatedAt:'' },
 { id:'r2',seriesId:'series',title:'Widersprüchliche Enthüllung',description:'',occurredAt:'2026-01-03T11:00:00.000Z',characterIds:[],kind:'identity_reveal',subjectCharacterId:'c2',canonicalValue:'Nina',createdAt:'',updatedAt:'' },
);
state.sceneVersions.push(
 { id:'v1',seriesId:'series',projectId:'ep1',sceneId:'scene-1',version:1,snapshot:{},note:'initial',createdAt:'' },
 { id:'v2',seriesId:'series',projectId:'ep2',sceneId:'scene-2',version:2,snapshot:{},note:'revision',createdAt:'' },
);
state.knowledge.push({id:'k1',seriesId:'series',characterId:'c1',fact:'Erfährt von Mara',factType:'fact',learnedAt:'2026-01-02T12:00:00.000Z',createdAt:'',updatedAt:''});
const scene = (id:string, characterIds:string[]) => ({id,index:1,title:id,location:'',timeOfDay:'',durationSec:10,cameraMovement:'Statisch' as const,characterIds,narrationText:'Elias hat Angst und will die Wahrheit finden.',dialogueText:'Ich vertraue dir nicht.',subtitleText:'',soundCue:'',imagePrompt:'',videoPrompt:'',status:'Entwurf' as const});
const project = (id:string,title:string,createdAt:string,scenes:ReturnType<typeof scene>[]) => ({id,title,logline:'',genre:'',targetDurationSec:10,concept:'',story:'',screenplay:'',characterIds:[],scenes,assets:[],snapshots:[],status:'Konzept' as const,version:1,createdAt,updatedAt:createdAt}) as StudioProject;
const characters = [{id:'c1',name:'Elias',role:'Lead'},{id:'c2',name:'Mara',role:'Antagonistin'}] as CharacterProfile[];
const report = buildStorySupervisorReport(state,'series',[
 project('ep2','Episode 2','2026-01-02T00:00:00.000Z',[scene('scene-2',['c1','c2'])]),
 project('ep1','Episode 1','2026-01-01T00:00:00.000Z',[scene('scene-1',['c1'])]),
],characters);
assert.ok(report);
assert.equal(report.episodeCount,2);
assert.equal(report.sceneCount,2);
assert.deepEqual(report.episodes.map((item)=>item.title),['Episode 1','Episode 2']);
assert.equal(report.characterArcs.find((item)=>item.characterId==='c1')?.appearanceCount,2);
assert.deepEqual(report.characterArcs.find((item)=>item.characterId==='c1')?.episodeTitles,['Episode 1','Episode 2']);
assert.equal(report.revealTimeline.length,2);
assert.ok(Array.isArray(report.dramaturgyInsights));
assert.ok(report.dramaturgyInsights.every((insight) => insight.confidence === 'heuristic'));
assert.ok(report.dramaturgyInsights.some((insight) => ['emotion','motivation','contradiction'].includes(insight.category)));
assert.ok(report.conflicts.some((item)=>item.code==='STORY_CANON_DIVERGENCE' && item.characterId==='c2'));
assert.equal(buildStorySupervisorReport(state,'missing',[],characters),null);
console.log('Story Supervisor tests passed: cross-episode ordering, character arcs, reveal timeline and canon divergence.');

import { test } from 'node:test';
test('unlinked projects cannot contribute scene dialogue to the series report', () => {
  const isolated = emptyContinuityState();
  isolated.series.push({...state.series[0],projectIds:['ep1']});
  isolated.events.push({...state.events[0],title:'Neutrale Szene',description:''});
  const ownScene = {...scene('scene-1',['c1']),narrationText:'Elias öffnet die Tür.',dialogueText:''};
  const unrelated = {...ownScene,narrationText:'Er hat Angst und will fliehen.'};
  const result = buildStorySupervisorReport(isolated,'series',[
    project('ep1','Episode 1','2026-01-01T00:00:00Z',[ownScene]),
    project('unlinked','Unrelated','2026-01-02T00:00:00Z',[unrelated]),
  ],characters)!;
  assert.equal(result.episodeCount,1);
  assert.deepEqual(result.characterArcs[0]?.episodeTitles,['Episode 1']);
  assert.equal(result.dramaturgyInsights.length,0);
});

test('ambiguous scene in linked episodes retains history without borrowing dialogue', () => {
  const isolated = emptyContinuityState();
  isolated.series.push({...state.series[0],projectIds:['ep1','ep2']});
  isolated.events.push({...state.events[0],title:'Neutrale Szene',description:''});
  const result = buildStorySupervisorReport(isolated,'series',[
    project('ep1','Episode 1','2026-01-01T00:00:00Z',[scene('scene-1',['c1'])]),
    project('ep2','Episode 2','2026-01-02T00:00:00Z',[scene('scene-1',['c1'])]),
  ],characters)!;
  assert.equal(result.episodeCount,2);
  assert.deepEqual(result.characterArcs[0]?.episodeTitles,[]);
  assert.equal(result.dramaturgyInsights.length,0);
  assert.ok(result.dataWarnings.some(message=>message.includes('mehrdeutig')));
});

const castEpisode = (id: string, title: string, stamp: number, localCast: Array<{speakerId:string; voice:string}>) => ({
  ...project(id,title,`2026-01-0${stamp}T00:00:00Z`,[
    scene(`scene-${stamp}`,['c1','c2']),scene(`extra-${stamp}`,['c1','c2']),
  ]), ownerId:'owner',
  directorInput: {idea:title,characterId:'',offlineOnly:true,generateImages:false,roleDialogue:true,mixProjectMusic:false,localCast},
}) as StudioProject;
const pilotCast = [{speakerId:'narrator',voice:'de'},{speakerId:'c1',voice:'m3'},{speakerId:'c2',voice:'f3'}];
const pilot = castEpisode('ep1','Pilot',1,pilotCast);
const nextEpisode = castEpisode('ep2','Am Kai',2,[...pilotCast].reverse());
function seriesWithPilot() {
  const c = emptyContinuityState();
  c.series.push({...state.series[0],ownerId:'owner',projectIds:['ep1','ep2']});
  c.events.push({...state.events[1]}, {...state.events[1],id:'additional-fact',kind:'fact'});
  return c;
}

test('a later-linked pilot appears alongside an indexed episode without fabricated timeline entries or double counts', () => {
  const timeline = seriesWithPilot();
  const before = JSON.stringify([timeline,pilot,nextEpisode]);
  const result = buildStorySupervisorReport(timeline,'series',[nextEpisode,pilot],characters)!;
  assert.equal(result.episodeCount,2);
  assert.equal(result.sceneCount,4);
  assert.equal(result.characterArcs.length,2);
  for (const arc of result.characterArcs) {
    assert.equal(arc.appearanceCount,4);
    assert.deepEqual(arc.episodeTitles,['Pilot','Am Kai']);
    assert.equal(arc.firstAppearanceAt,state.events[1].occurredAt);
    assert.deepEqual(arc.localVoice,{voices:[arc.characterId === 'c1' ? 'm3' : 'f3'],episodeCount:2,conflicting:false});
    assert.match(arc.developmentSummary,/2 Folgen/);
  }
  assert.equal(JSON.stringify([timeline,pilot,nextEpisode]),before);
  const noEvents = seriesWithPilot();
  noEvents.events=[];
  const linked = buildStorySupervisorReport(noEvents,'series',[pilot,{...nextEpisode,title:'Pilot'}],characters)!;
  assert.equal(linked.characterArcs[0].firstAppearanceAt,undefined);
  assert.deepEqual(linked.characterArcs[0].episodeTitles,['Pilot','Pilot']);
  assert.deepEqual(linked.dramaturgyInsights,[]);
});

test('only valid local plans from linked, unambiguous owner episodes can contribute to casting', () => {
  const c = seriesWithPilot();
  c.sceneVersions.push({...state.sceneVersions[0],projectId:'foreign',sceneId:'foreign-only'});
  const changed = [{speakerId:'c1',voice:'m2'},{speakerId:'c2',voice:'m3'}];
  const outside = castEpisode('external','Fremder Titel',3,changed);
  const foreign = {...outside,id:'foreign',ownerId:'other'};
  const others = buildStorySupervisorReport(c,'series',[pilot,nextEpisode,outside,foreign],characters)!;
  assert.deepEqual(others.characterArcs.find(arc=>arc.characterId==='c1')?.localVoice,{voices:['m3'],episodeCount:2,conflicting:false});
  assert.ok(!JSON.stringify(others).includes('Fremder Titel'));
  const duplicate = buildStorySupervisorReport(c,'series',[pilot,nextEpisode,{...foreign,id:'ep2'}],characters)!;
  assert.equal(duplicate.episodeCount,1);
  assert.equal(duplicate.characterArcs[0].localVoice?.episodeCount,1);
  const conflict = buildStorySupervisorReport(c,'series',[pilot,castEpisode('ep2','Fortsetzung',2,changed)],characters)!;
  assert.ok(conflict.characterArcs.every(arc=>arc.localVoice?.conflicting));
  const reassigned = buildStorySupervisorReport(c,'series',[pilot,castEpisode('ep2','Fortsetzung',2,[changed[1]])],characters)!;
  assert.ok(reassigned.characterArcs.find(arc=>arc.characterId==='c1')?.localVoice?.conflicting);
  const invalid = buildStorySupervisorReport(c,'series',[pilot,castEpisode('ep2','Fehler',2,[changed[0],changed[0]])],characters)!;
  assert.equal(invalid.characterArcs[0].localVoice?.episodeCount,1);
  assert.ok(invalid.dataWarnings.some(message=>message.includes('Fehler') && message.includes('ungültig')));
});
