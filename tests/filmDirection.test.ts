import assert from 'node:assert/strict';
import { buildContinuityDirectorContext, createDirectorEpisodeReservations, detectSemanticContinuityConflicts, planDirectorSeriesEpisode, recordFilmProductionContinuity, recordFilmSceneRevision, resolveFilmCameraMovement } from '../server/filmDirection.ts';
import { emptyContinuityState } from '../src/types/continuity.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';

assert.equal(resolveFilmCameraMovement('Schwenk Rechts', 0), 'Schwenk Rechts');
assert.equal(resolveFilmCameraMovement('Vertikaler Tilt', 2), 'Vertikaler Tilt');
assert.equal(resolveFilmCameraMovement('Statisch', 5), 'Statisch');

assert.equal(resolveFilmCameraMovement(undefined, 0), 'Statisch');
assert.equal(resolveFilmCameraMovement(null, 1), 'Langsamer Zoom-In');
assert.equal(resolveFilmCameraMovement('nicht erlaubt', 2), 'Sanfter Zoom-Out');
assert.equal(resolveFilmCameraMovement('nicht erlaubt', -1), 'Vertikaler Tilt');
assert.equal(resolveFilmCameraMovement('nicht erlaubt', Number.NaN), 'Statisch');

console.log('Film direction tests passed: valid AI camera movements are preserved and invalid values safely fall back.');
{
  const state = emptyContinuityState();
  const series = { id: 'series-a', title: 'ZERO Test', logline: 'Mystery', genre: 'Thriller', bible: 'Niemand kennt die Wahrheit vor Folge 4.', projectIds: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  state.series.push(series);
  state.events.push({ id: 'event-a', seriesId: series.id, title: 'Die Nachricht', description: 'Elias findet das Telefon.', occurredAt: '2026-01-01T10:00:00.000Z', characterIds: ['character-a'], createdAt: '', updatedAt: '' });
  state.knowledge.push({ id: 'knowledge-a', seriesId: series.id, characterId: 'character-a', fact: 'Elias kennt die Nachricht.', sourceEventId: 'event-a', learnedAt: '2026-01-01T10:01:00.000Z', createdAt: '', updatedAt: '' });
  const context = buildContinuityDirectorContext(state, series.id, ['character-a']);
  assert.ok(context?.promptText.includes('Niemand kennt die Wahrheit vor Folge 4.')); assert.ok(context?.promptText.includes('Elias kennt die Nachricht.')); assert.equal(context?.conflicts.length, 0);
  assert.equal(buildContinuityDirectorContext(state, 'archived-or-missing'), null);
  const scene = { id: 'scene-a', index: 1, title: 'Fund', location: 'Berlin', timeOfDay: 'Nacht', durationSec: 15, cameraMovement: 'Statisch', characterIds: ['character-a'], narrationText: 'Ein Telefon klingelt.', dialogueText: '', subtitleText: 'Wer ist da?', soundCue: 'Pulsierender Bass', imagePrompt: 'night', videoPrompt: 'slow', status: 'Entwurf' } as FilmScene;
  const project = { id: 'project-a', title: 'Episode 1', logline: 'Start', genre: 'Thriller', targetDurationSec: 15, concept: '', story: '', screenplay: '', characterIds: ['character-a'], scenes: [scene], assets: [], snapshots: [], status: 'Konzept', version: 1, createdAt: '2026-01-01T10:02:00.000Z', updatedAt: '2026-01-01T10:02:00.000Z' } as StudioProject;
  const recorded = recordFilmProductionContinuity(state, series.id, project);
  assert.equal(recorded.eventsCreated, 1); assert.equal(recorded.sceneVersionsCreated, 1); assert.ok(series.projectIds.includes(project.id));
  const revision = recordFilmSceneRevision(state, series.id, project, { ...scene, title: 'Fund — neue Fassung' });
  assert.equal(revision.version, 2); assert.equal(state.sceneVersions.length, 2);
  assert.equal(state.events.find((item) => item.sceneId === scene.id)?.title, 'Episode 1 — Fund — neue Fassung');
  const broken = emptyContinuityState(); broken.series.push({ ...series, id: 'series-b', projectIds: [] });
  broken.events.push({ id: 'future-event', seriesId: 'series-b', title: 'Später', description: '', occurredAt: '2026-01-03T00:00:00.000Z', characterIds: [], createdAt: '', updatedAt: '' });
  broken.knowledge.push({ id: 'future-knowledge', seriesId: 'series-b', characterId: 'character-a', fact: 'Kennt das Geheimnis', sourceEventId: 'future-event', learnedAt: '2026-01-02T00:00:00.000Z', createdAt: '', updatedAt: '' });
  assert.equal(buildContinuityDirectorContext(broken, 'series-b')?.conflicts.length, 1);
}
console.log('Continuity-aware film direction tests passed: canon context, event/knowledge conflicts, production timeline and append-only scene versions.');
test('completed unnumbered local pilot supplies recordings but no numbered story, future or later drafts',()=>{
  const state=emptyContinuityState();
  const series={id:'s',ownerId:'owner',title:'Kai',genre:'',logline:'',bible:'',
    projectIds:['pilot','old','new','unlisted'],createdAt:'2026-12-03T08:00:00Z',updatedAt:''};
  state.series.push(series);
  const film=(id:string,idea:string)=>({id,ownerId:'owner',status:'Schnittbereit',scenes:[],
    createdAt:'2026-12-01T10:00:00Z',updatedAt:'2026-12-02T18:00:00Z',
    directorMode:'storyboard',directorVoice:'local',directorInput:{idea,roleDialogue:true,offlineOnly:true,
      localCast:[{speakerId:'jaro',voice:'thorsten'}]}} as unknown as StudioProject);
  const pilot=film('pilot','Am Kai.\nDialog [Jaro]: Bitte bleib.');
  const extras=[film('old','S01E01'),film('new','S01E05'),film('unlisted','Am Steg.')];
  const plan=(first:StudioProject,idea='Staffel 1, Folge 2')=>planDirectorSeriesEpisode(state,series,[first,...extras],'owner',idea);
  const result=plan(pilot);
  assert.deepEqual(result.history.map(p=>p.id),['old']);
  assert.deepEqual(result.localRecordingHistory.map(p=>p.id),['old','pilot']);
  assert.equal(result.localRecordingHistory[1],pilot);
  const plain=plan(pilot,'Noch ein Film am Steg.');
  assert.deepEqual(plain.localRecordingHistory,plain.history);
  for(const changed of [{status:'Konzept' as const},{ownerId:'other'},{updatedAt:'2026-12-04T10:00:00Z'},
    {directorLocalRoleFallback:true},{directorInput:undefined},{directorVoice:'gemini' as const},{createdAt:'invalid'}]){
    assert.deepEqual(plan({...pilot,...changed} as StudioProject).localRecordingHistory.map(p=>p.id),['old']);
  }
  for(const header of ['S01E09','Staffel 2','S01E00','S1E1\nS2E4']){
    assert.deepEqual(plan(film('pilot',header)).localRecordingHistory.map(p=>p.id),['old']);
  }
});

test('an unnumbered series brief has a local reservation and finds the original without guessing a sequel',()=>{
  const state=emptyContinuityState();
  const series={id:'harbor',ownerId:'owner',title:'Hafen',genre:'',logline:'',bible:'',
    projectIds:['first','foreign','numbered'],createdAt:'',updatedAt:''};
  state.series.push(series);
  const idea='Am Hafen.\nDialog [Mara]: Tür auf!';
  const row=(id:string,text:string,ownerId='owner')=>({id,ownerId,status:'Konzept',scenes:[],directorInput:{idea:text}} as unknown as StudioProject);
  const rows=[row('first',idea),row('foreign','Andere Geschichte','other'),row('unlinked','Zwischenfall'),
    row('numbered','Serie: Hafen\nS1E1\nAbschied')];
  const plan=(text:string)=>planDirectorSeriesEpisode(state,series,rows,'owner',text);
  const same=plan('  Am   Hafen.\r\n\r\nDialog [Mara]: Tu\u0308r auf!   ');
  assert.equal(same.duplicate?.id,'first');
  assert.equal(same.reservation,plan(idea).reservation);
  assert.ok(same.reservation);
  for(const other of ['S1E2\n'+idea,idea+'?',idea.replace('\n',' '),'Andere Geschichte','Abschied','Zwischenfall']){
    assert.equal(plan(other).duplicate,undefined);
  }
  const reserve=createDirectorEpisodeReservations();
  const done=reserve('owner',series.id,same.reservation!)!;
  assert.equal(reserve('owner',series.id,plan(idea).reservation!),undefined);
  assert.equal(typeof reserve('other',series.id,same.reservation!),'function');
  assert.equal(typeof reserve('owner','other',same.reservation!),'function');
  assert.equal(typeof reserve('owner',series.id,{season:1,episode:2}),'function');
  done();
  assert.equal(typeof reserve('owner',series.id,same.reservation!),'function');
});
test('season rollover keeps the 101st link, duplicate preflight and prior episode across a round trip', () => {
  const state = emptyContinuityState();
  const series = { id:'long', ownerId:'owner', title:'Hafen', logline:'', genre:'', bible:'',
    projectIds:Array.from({length:100},(_,i)=>'old-'+(i+1)), createdAt:'', updatedAt:'' };
  state.series.push(series);
  const original = [...series.projectIds];
  const project = {id:'next',ownerId:'owner',title:'Die Rückkehr',status:'Exportiert',
    createdAt:'2026-01-03T11:00:00Z',directorInput:{idea:'Serie: Hafen\nS2E1'},
    scenes:[{id:'quay',index:1,title:'Ufer',durationSec:10,characterIds:[],videoPrompt:'Ein Licht.'}]} as StudioProject;
  for (let i=0;i<2;i++) recordFilmProductionContinuity(state,series.id,project);
  const restored = structuredClone(state);
  assert.deepEqual(restored.series[0].projectIds,[...original,'next']);
  assert.equal(restored.events.length,1);
  assert.equal(restored.sceneVersions.length,1);
  const projects = [...original.map((id,i)=>({id,ownerId:'owner',status:'Exportiert',scenes:[],
    directorInput:{idea:'Staffel 1, Folge '+(i+1)}} as unknown as StudioProject)),project];
  const plan = (idea:string) => planDirectorSeriesEpisode(restored,restored.series[0],projects,'owner',idea);
  assert.equal(plan('Season 2, Episode 1').duplicate?.id,'next');
  assert.equal(plan('S2E2').history[0]?.id,'next');
  assert.equal(plan('S1E100').history[0]?.id,'old-99');
});
{
  const state = emptyContinuityState();
  const series = {
    id: 'series-order', title: 'Projekt Null', logline: '', genre: '', bible: 'Die Uhr ist kanonisch.',
    projectIds: ['future', 'earlier', 'foreign', 'previous', 'unfinished', 'old'], createdAt: '', updatedAt: '',
  };
  state.series.push(series);
  const episode = (id: string, header?: string, status: StudioProject['status'] = 'Schnittbereit', ownerId = 'owner') => ({
    id, ownerId, status,
    directorInput: { idea: header ? `Projekt Null\n${header}` : 'Archiv ohne Episodennummer' },
    scenes: [{ id: `scene-${id}` }],
  } as StudioProject);
  const projects = [
    episode('previous', 'Staffel 2\nFolge 3'), episode('earlier', 'Season 1, Episode 8'),
    episode('foreign', 'S02E04', 'Exportiert', 'andere-person'), episode('future', 'S03E01'),
    episode('unfinished', 'S02E02', 'Konzept'), episode('old'), episode('unlinked', 'S02E04'),
  ];
  const event = (id: string, sceneId?: string) => ({
    id, seriesId: series.id, title: id, description: '', occurredAt: '2026-02-01T00:00:00Z',
    sceneId, characterIds: [], createdAt: '', updatedAt: '',
  });
  state.events.push(event('previous-event', 'scene-previous'), event('future-event', 'scene-future'), event('historical-future-event', 'retired-future-scene'), event('foreign-event', 'scene-foreign'), event('manual-canon'));
  state.sceneVersions.push({ id: 'v', seriesId: series.id, projectId: 'future', sceneId: 'retired-future-scene', version: 1, snapshot: {}, note: '', createdAt: '' });
  state.knowledge.push({ id: 'future-knowledge', seriesId: series.id, characterId: 'character', fact: 'Ein späteres Geheimnis', sourceEventId: 'future-event', learnedAt: '2026-02-01T00:00:00Z', createdAt: '', updatedAt: '' });

  const plan = planDirectorSeriesEpisode(state, series, projects, 'owner', 'Serie: Projekt Null\nStaffel 2, Folge 4');
  assert.equal(plan.duplicate, undefined);
  assert.deepEqual(plan.history.map(p => p.id), ['previous', 'earlier']);
  const context = buildContinuityDirectorContext(plan.state, series.id);
  assert.match(context!.promptText, /previous-event/);
  assert.match(context!.promptText, /manual-canon/);
  assert.doesNotMatch(context!.promptText, /future-event|foreign-event|späteres Geheimnis/);
  assert.equal(state.events.length, 5);
  assert.equal(state.knowledge.length, 1);
  assert.equal(planDirectorSeriesEpisode(state, series, projects, 'owner', 'Staffel 2, Folge 2').duplicate?.id, 'unfinished');
  assert.equal(planDirectorSeriesEpisode(state, series, projects, 'owner', 'Neue Folge ohne Nummer').history[0]?.id, 'old');

  const reserve = createDirectorEpisodeReservations();
  const number = { season: 2, episode: 4 };
  const release = reserve('owner', series.id, number)!;
  assert.equal(reserve('owner', series.id, number), undefined);
  assert.equal(typeof reserve('anderer-owner', series.id, number), 'function');
  release();
  const releaseNext = reserve('owner', series.id, number)!;
  assert.equal(typeof releaseNext, 'function');
  release();
  assert.equal(reserve('owner', series.id, number), undefined);
  releaseNext();
}
{
  const state = emptyContinuityState();
  state.series.push({ id: 'semantic', title: 'Semantic', logline: '', genre: '', bible: '', projectIds: ['project-a'], createdAt: '', updatedAt: '' });
  state.events.push({ id: 'death', seriesId: 'semantic', title: 'Elias stirbt', description: '', occurredAt: '2026-02-02T00:00:00.000Z', characterIds: [], kind: 'death', subjectCharacterId: 'character-a', createdAt: '', updatedAt: '' });
  state.events.push({ id: 'scene-after-death', seriesId: 'semantic', title: 'Elias steht auf', description: 'Elias betritt den Raum.', occurredAt: '2026-02-03T00:00:00.000Z', sceneId: 'scene-after-death', characterIds: ['character-a'], kind: 'scene', createdAt: '', updatedAt: '' });
  state.sceneVersions.push({ id: 'version-a', seriesId: 'semantic', projectId: 'project-a', sceneId: 'scene-after-death', version: 1, snapshot: {}, note: '', createdAt: '' });
  state.events.push({ id: 'identity', seriesId: 'semantic', title: 'Wahre Identität', description: '', occurredAt: '2026-02-05T00:00:00.000Z', characterIds: [], kind: 'identity_reveal', subjectCharacterId: 'character-b', canonicalValue: 'Mara Winter', createdAt: '', updatedAt: '' });
  state.events.push({ id: 'early-identity-scene', seriesId: 'semantic', title: 'Hinweis', description: 'Mara Winter wird im Bericht genannt.', occurredAt: '2026-02-04T00:00:00.000Z', sceneId: 'early-identity-scene', characterIds: ['character-b'], kind: 'scene', createdAt: '', updatedAt: '' });
  state.events.push({ id: 'secret', seriesId: 'semantic', title: 'Geheimnis enthüllt', description: '', occurredAt: '2026-02-07T00:00:00.000Z', characterIds: [], kind: 'secret_reveal', subjectCharacterId: 'character-a', canonicalValue: 'Der Schlüssel liegt im Keller', createdAt: '', updatedAt: '' });
  state.knowledge.push({ id: 'early-secret-knowledge', seriesId: 'semantic', characterId: 'character-b', subjectCharacterId: 'character-a', factType: 'secret', canonicalValue: 'Der Schlüssel liegt im Keller', fact: 'Kennt das Geheimnis', learnedAt: '2026-02-06T00:00:00.000Z', createdAt: '', updatedAt: '' });
  state.knowledge.push({ id: 'identity-known-too-early', seriesId: 'semantic', characterId: 'character-a', subjectCharacterId: 'character-b', factType: 'identity', canonicalValue: 'Mara Winter', fact: 'Kennt die Identität zu früh', learnedAt: '2026-02-04T00:00:00.000Z', createdAt: '', updatedAt: '' });
  state.knowledge.push({ id: 'identity-wrong-after-reveal', seriesId: 'semantic', characterId: 'character-a', subjectCharacterId: 'character-b', factType: 'identity', canonicalValue: 'Alias X', fact: 'Falsche Identität bleibt bestehen', learnedAt: '2026-02-06T00:00:00.000Z', createdAt: '', updatedAt: '' });
  const semanticConflicts = detectSemanticContinuityConflicts(state, 'semantic');
  assert.ok(semanticConflicts.some((item) => item.code === 'DEAD_CHARACTER_ON_SCREEN' && item.sceneId === 'scene-after-death'));
  assert.ok(semanticConflicts.some((item) => item.code === 'IDENTITY_REVEALED_EARLY' && item.sceneId === 'early-identity-scene'));
  assert.ok(semanticConflicts.some((item) => item.code === 'SECRET_KNOWN_EARLY'));
  assert.ok(semanticConflicts.some((item) => item.code === 'IDENTITY_KNOWLEDGE_EARLY'));
  assert.ok(semanticConflicts.some((item) => item.code === 'IDENTITY_CANON_MISMATCH'));
  state.events.find((item) => item.id === 'scene-after-death')!.timeMode = 'flashback';
  assert.ok(!detectSemanticContinuityConflicts(state, 'semantic').some((item) => item.code === 'DEAD_CHARACTER_ON_SCREEN'));
}
console.log('Semantic continuity tests passed: death chronology, premature identity/secret reveals, early knowledge and flashback exemption.');

import { test } from 'node:test';
test('series conflict points only to an unambiguous linked project in its own series', () => {
  const state = emptyContinuityState();
  state.series.push({id:'s',title:'Test',logline:'',genre:'',bible:'',projectIds:['p','p2'],createdAt:'',updatedAt:''});
  state.events.push(
    {id:'death',seriesId:'s',title:'Tod',description:'',occurredAt:'2026-01-01T00:00:00Z',kind:'death',subjectCharacterId:'c',characterIds:[],createdAt:'',updatedAt:''},
    {id:'scene-event',seriesId:'s',title:'Wieder da',description:'',occurredAt:'2026-01-02T00:00:00Z',sceneId:'same-scene',characterIds:['c'],createdAt:'',updatedAt:''},
  );
  const version = {id:'v',seriesId:'s',sceneId:'same-scene',projectId:'p',version:1,snapshot:{},note:'',createdAt:''};
  state.sceneVersions.push(version,{...version,id:'foreign-v',seriesId:'other',projectId:'foreign-project',version:9});
  assert.equal(detectSemanticContinuityConflicts(state,'s')[0]?.projectId,'p');
  state.sceneVersions.push({...version,id:'v2',projectId:'p2',version:2});
  assert.equal(detectSemanticContinuityConflicts(state,'s')[0]?.projectId,undefined);
});
test('duplicate series records do not produce a canonical director context', () => {
  const state = emptyContinuityState();
  const series = {id:'s',title:'Test',logline:'',genre:'',bible:'',projectIds:[],createdAt:'',updatedAt:''};
  state.series.push(series,{...series,title:'Andere Serie',archivedAt:'2026-01-01T00:00:00Z'});
  assert.equal(buildContinuityDirectorContext(state,'s'),null);
});
