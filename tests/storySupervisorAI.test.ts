import assert from 'node:assert/strict';
import { buildStorySupervisorAiPrompt, parseStorySupervisorAiResponse } from '../server/storySupervisorAI.ts';
import { compareDramaturgyAnalyses, createDramaturgyAnalysisVersion } from '../server/dramaturgyVersions.ts';
import type { ContinuityState } from '../src/types/continuity.ts';
import type { CharacterProfile, StudioProject } from '../src/types/zero.ts';

const state: ContinuityState = {
  series: [],
  knowledge: [{ id:'k1', seriesId:'s1', characterId:'c1', fact:'Elias erfährt vom Schlüssel.', sourceEventId:'e1', learnedAt:'2026-01-01T00:00:00Z', factType:'secret', subjectCharacterId:'c2', canonicalValue:'der Schlüssel', createdAt:'', updatedAt:'' }],
  locations: [], sceneVersions: [],
  relationships: [{ id:'r1', seriesId:'s1', fromCharacterId:'c1', toCharacterId:'c2', type:'misstrauen', description:'Elias vermutet Verrat.' ,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-02T00:00:00Z'}],
  events: [{ id:'e1', seriesId:'s1', title:'Geständnis', description:'Mara lügt über den Schlüssel.', occurredAt:'2026-01-01T00:00:00Z', sceneId:'sc1', characterIds:['c1','c2'], kind:'secret_reveal', subjectCharacterId:'c2', canonicalValue:'der Schlüssel', timeMode:'present', createdAt:'',updatedAt:'' }],
};
const series = { id:'s1', title:'Der fehlende Tag', logline:'Ein Geheimnis zerreißt Vertrauen.', genre:'Mystery', bible:'Elias darf die Wahrheit erst im Finale erfahren.', projectIds:['p1'], createdAt:'',updatedAt:'' };
const scene = { id:'sc1', index:1, title:'Das Geständnis', location:'',timeOfDay:'',durationSec:20,cameraMovement:'Statisch' as const,characterIds:['c1','c2'],narrationText:'Elias sucht nach der Wahrheit.',dialogueText:'Mara: Ich habe dich nie gesehen.',subtitleText:'',soundCue:'',imagePrompt:'',videoPrompt:'',status:'Entwurf' as const };
const project = { id:'p1',title:'Episode 1',logline:'',genre:'',targetDurationSec:20,concept:'',story:'',screenplay:'',characterIds:['c1','c2'],scenes:[scene],assets:[],snapshots:[],status:'Konzept' as const,version:1,createdAt:'',updatedAt:'' } as StudioProject;
const characters = [{id:'c1',name:'Elias',role:'Lead'},{id:'c2',name:'Mara',role:'Antagonistin'}] as CharacterProfile[];
const built = buildStorySupervisorAiPrompt({series,state,projects:[project],characters});
assert.match(built.prompt,/Episode 1/);
assert.match(built.prompt,/Elias sucht nach der Wahrheit/);
assert.match(built.prompt,/misstrauen/);
assert.match(built.prompt,/erst im Finale/);
assert.match(built.prompt,/sourceEventId/);
assert.match(built.prompt,/canonicalValue/);
assert.match(built.prompt,/sceneId/);
assert.match(built.prompt,/updatedAt/);
assert.deepEqual(built.validCharacterIds.sort(),['c1','c2']);
const response = parseStorySupervisorAiResponse(JSON.stringify({
 overallAssessment:'Die Beziehung kippt durch ein wiederholtes Vermeidungsverhalten.',
 characterAnalyses:[{characterId:'c1',psychologicalProfile:'Kontrollbedürftig',coreMotivation:'Wahrheit',emotionalArc:'Misstrauen wächst',relationshipDynamics:['Misstrauen zu Mara'],contradictions:[]} ,{characterId:'unknown',psychologicalProfile:'fake'}],
 findings:[{id:'f1',category:'subtext',severity:'warning',characterIds:['c1','unknown'],episodeTitle:'Episode 1',sceneTitle:'Das Geständnis',evidence:'Mara weicht der Frage aus.',interpretation:'Schutz durch Lüge',recommendation:'Subtext über Handlung verstärken.',confidence:'medium'}],
 storyRecommendations:['Lass die Lüge später einen Preis haben.'],
}),built.validCharacterIds);
assert.equal(response.characterAnalyses.length,1);
assert.deepEqual(response.findings[0].characterIds,['c1']);
assert.equal(response.findings[0].category,'subtext');
assert.throws(()=>parseStorySupervisorAiResponse('kein JSON',built.validCharacterIds),/kein JSON/);
assert.throws(()=>parseStorySupervisorAiResponse('{"overallAssessment":"","findings":[]}',built.validCharacterIds),/keine verwertbare Analyse/);
console.log('Story Supervisor AI tests passed: series context, relationship/subtext prompt and strict response validation.');

const versionOne = createDramaturgyAnalysisVersion({seriesId:'s1',modelId:'free-test',costMode:'confirmed-free-cloud',analysis:response,source:'episode-one'});
const changed = {...response,characterAnalyses:[{...response.characterAnalyses[0],coreMotivation:'Schutz statt Wahrheit'}],findings:[...response.findings,{...response.findings[0],id:'f2',category:'contradiction' as const,evidence:'Sie sagt A',interpretation:'Handelt gegenteilig'},{...response.findings[0],id:'f3',category:'subtext' as const,evidence:'Sie schweigt',interpretation:'Verbirgt Angst'}]};
const versionTwo = createDramaturgyAnalysisVersion({seriesId:'s1',modelId:'free-test',costMode:'confirmed-free-cloud',analysis:changed,previous:versionOne,source:'episode-two'});
assert.equal(versionTwo.version,2);
assert.equal(versionTwo.comparison?.previousVersion,1);
assert.ok(versionTwo.comparison?.changedCharacters.some(x=>x.characterId==='c1'&&x.changedFields.includes('coreMotivation')));
assert.equal(versionTwo.comparison?.newContradictions.length,1);
assert.equal(versionTwo.comparison?.newSubtext.length,1);
assert.equal(versionOne.comparison,undefined,'previous analysis versions remain immutable');
console.log('Versioned dramaturgy comparison tests passed.');

import { test } from 'node:test';
test('long series context stays valid JSON and includes evidence from multiple episodes', () => {
  const longScene = (id: string, index: number) => ({...scene,id,index,narrationText:'Er sagt: "Wahrheit".\n'.repeat(100),dialogueText:'Mara: "Ich weiss es."\n'.repeat(100),subtitleText:'Untertitel '.repeat(100)});
  const first = {...project,scenes:Array.from({length:60},(_,i)=>longScene(`first-${i}`,i+1))};
  const second = {...project,id:'p2',title:'Episode 2',scenes:Array.from({length:60},(_,i)=>longScene(`second-${i}`,i+1))};
  const result = buildStorySupervisorAiPrompt({series:{...series,projectIds:['p1','p2']},state,projects:[first,second],characters});
  assert.ok(result.prompt.length<=22_000);
  const payload = JSON.parse(result.prompt.split('\n\n').at(-1)!);
  assert.equal(payload.coverage.scenes,120);
  assert.equal(payload.coverage.episodes,2);
  assert.equal(payload.episodes.length,2);
  assert.ok(payload.episodes.every((episode: {scenes:unknown[]}) => episode.scenes.length>0));
  assert.ok(payload.timeline.some((event: {id:string})=>event.id==='e1'));
  assert.ok(payload.knowledge.some((entry: {sourceEventId:string})=>entry.sourceEventId==='e1'));
});
