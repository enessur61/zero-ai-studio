import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { PersistentStateConflictError } from '../server/persistence.ts';
import { ZERO_ADMIN_PRINCIPAL } from '../server/projectIdentity.ts';
import { createApiAuthMiddleware } from '../server/apiAuth.ts';
import { createContinuityRouter } from '../src/routes/continuity.ts';
import { emptyContinuityState } from '../src/types/continuity.ts';
import type { ZeroDatabase } from '../server/store.ts';

const foreign = { id: 'user:12345678-1234-4234-8234-123456789abc', role: 'user' as const };
let db = {
  characters: [{ id: 'character-a', ownerId: ZERO_ADMIN_PRINCIPAL.id }, { id: 'character-b', ownerId: ZERO_ADMIN_PRINCIPAL.id }, { id: 'foreign-character', ownerId: foreign.id }],
  projects: [{ id: 'project-a', ownerId: ZERO_ADMIN_PRINCIPAL.id, title: 'Testprojekt', version: 1, updatedAt: '2026-12-13T12:00:00.000Z', assets: [], snapshots: [], scenes: [{ id: 'scene-a', index: 0, title: 'Original scene', durationSec: 12, narrationText: 'Alter Erzähltext', dialogueText: 'Alter Dialog', subtitleText: 'Alter Untertitel' }] }],
  continuity: emptyContinuityState(),
} as unknown as ZeroDatabase;

let forceConflict = false;
const store = {
  async loadDb() { return structuredClone(db); },
  async saveDb(next: ZeroDatabase) {
    if (forceConflict) {
      forceConflict = false;
      throw new PersistentStateConflictError(4, 5);
    }
    db = next;
  },
};

const app = express();
app.use(express.json());
app.use('/api', createApiAuthMiddleware({
  isProduction: true,
  adminPassword: 'test-admin-password-long',
  sessionSecret: 'test-session-secret-long-enough-for-production-check',
  hasValidSession: async (request) => ['zero_session=valid-test-session', 'zero_session=foreign-test-session'].includes(String(request.headers.cookie)),
  onAuthenticated: (request, response, next) => {
    response.locals.zeroProjectPrincipal = request.headers.cookie === 'zero_session=foreign-test-session' ? foreign : ZERO_ADMIN_PRINCIPAL;
    next();
  },
}));
app.use('/api/continuity', createContinuityRouter(store));
app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  if (error instanceof PersistentStateConflictError) {
    response.status(409).json({
      error: 'Der Datenstand wurde parallel geändert. Bitte neu laden und erneut versuchen.',
      code: 'PERSISTENCE_REVISION_CONFLICT',
      expectedRevision: error.expectedRevision,
      actualRevision: error.actualRevision,
    });
    return;
  }
  response.status(500).json({ error: 'Interner Serverfehler.' });
});

const server = createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}/api/continuity`;
const headers = { 'content-type': 'application/json', cookie: 'zero_session=valid-test-session' };
async function request(path: string, method = 'GET', body?: unknown, authenticated = true) {
  return fetch(baseUrl + path, {
    method,
    headers: authenticated ? headers : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function json(response: Response) { return response.json() as Promise<Record<string, any>>; }

try {
  const unauthorized = await request('/series', 'GET', undefined, false);
  assert.equal(unauthorized.status, 401, 'the shared production API auth gate must reject unauthenticated requests');

  const created = await request('/series', 'POST', {
    title: 'Testserie', logline: 'Mystery', genre: 'Thriller', bible: 'Serienbibel',
    projectIds: ['project-a'],
  });
  assert.equal(created.status, 201);
  const series = (await json(created)).series;
  assert.equal(series.title, 'Testserie');
  const seriesId = series.id as string;
  assert.equal(series.ownerId, ZERO_ADMIN_PRINCIPAL.id);
  // Imported duplicate IDs must not expose another series or authorize a new link.
  const duplicateSeries = {...db.continuity!.series[0],ownerId:foreign.id,projectIds:[]};
  db.continuity!.series.push(duplicateSeries);
  assert.deepEqual((await json(await request('/series'))).series,[]);
  assert.equal((await request(`/series/${seriesId}`)).status,404);
  db.continuity!.series.pop();
  db.projects.push({...db.projects[0],ownerId:foreign.id});
  assert.equal((await request(`/series/${seriesId}`)).status,404);
  assert.equal((await request('/series','POST',{title:'Ungültig',projectIds:['project-a']})).status,400);
  db.projects.pop();

  const foreignHeaders = { ...headers, cookie: 'zero_session=foreign-test-session' };
  const foreignList = await fetch(baseUrl + '/series', { headers: foreignHeaders });
  assert.deepEqual((await json(foreignList)).series, []);
  const foreignRead = await fetch(baseUrl + `/series/${seriesId}`, { headers: foreignHeaders });
  assert.equal(foreignRead.status, 404);
  const foreignWrite = await fetch(baseUrl + `/series/${seriesId}`, { method: 'PUT', headers: foreignHeaders, body: JSON.stringify({ title: 'Forbidden' }) });
  assert.equal(foreignWrite.status, 404);
  assert.equal((await request(`/series/${seriesId}/knowledge`, 'POST', { characterId: 'foreign-character', fact: 'Forbidden' })).status, 400);


  const updated = await request(`/series/${seriesId}`, 'PUT', { title: 'Testserie 2', projectIds: ['project-a'] });
  assert.equal(updated.status, 200);
  assert.equal((await json(updated)).series.title, 'Testserie 2');

  const analysis = {
    id: 'analysis-test-1', seriesId, version: 1, createdAt: new Date().toISOString(), modelId: 'local-test-model',
    costMode: 'local' as const, sourceFingerprint: 'test-fingerprint',
    analysis: { overallAssessment: 'Testanalyse', characterAnalyses: [], storyRecommendations: [], findings: [
      { id: 'finding-test-1', category: 'motivation', severity: 'warning', characterIds: ['character-a'], episodeTitle: 'Episode 1', sceneTitle: 'Original scene', evidence: 'Alter Erzähltext', interpretation: 'Motivation unklar', recommendation: 'Dialog präzisieren', confidence: 'high' },
    ] },
  };
  db.continuity!.dramaturgyAnalyses.push(analysis);

  const applyPath = `/series/${seriesId}/dramaturgy-analyses/1/apply`;
  const applyBody = (decisionId: string) => ({ confirmed: true, decisionId, findingId: 'finding-test-1', projectId: 'project-a', sceneId: 'scene-a', field: 'dialogueText', expectedProjectVersion: 1, expectedProjectUpdatedAt: '2026-12-13T12:00:00.000Z', expectedPreviousText: 'Alter Dialog', replacementText: 'Neuer, manuell geprüfter Dialog' });
  const noApproval = await request(applyPath, 'POST', applyBody('missing-approval'));
  assert.equal(noApproval.status, 403, 'application without manual approval must be blocked');

  const rejectedResponse = await request(`/series/${seriesId}/dramaturgy-analyses/1/decisions`, 'POST', { findingId: 'finding-test-1', approved: false, note: 'Abgelehnt' });
  assert.equal(rejectedResponse.status, 201);
  const rejectedDecision = (await json(rejectedResponse)).decision;
  const rejectedApply = await request(applyPath, 'POST', applyBody(rejectedDecision.id));
  assert.equal(rejectedApply.status, 403, 'a rejected correction must never be applied');

  const firstApprovalResponse = await request(`/series/${seriesId}/dramaturgy-analyses/1/decisions`, 'POST', { findingId: 'finding-test-1', approved: true, note: 'Freigegeben' });
  const firstApproval = (await json(firstApprovalResponse)).decision;
  const laterRejectionResponse = await request(`/series/${seriesId}/dramaturgy-analyses/1/decisions`, 'POST', { findingId: 'finding-test-1', approved: false, note: 'Freigabe widerrufen' });
  assert.equal(laterRejectionResponse.status, 201);
  const staleApply = await request(applyPath, 'POST', applyBody(firstApproval.id));
  assert.equal(staleApply.status, 403, 'a superseded approval must not authorize application');

  const finalApprovalResponse = await request(`/series/${seriesId}/dramaturgy-analyses/1/decisions`, 'POST', { findingId: 'finding-test-1', approved: true, note: 'Erneut ausdrücklich freigegeben' });
  const finalApproval = (await json(finalApprovalResponse)).decision;
  const unconfirmedApply = await request(applyPath, 'POST', { ...applyBody(finalApproval.id), confirmed: false });
  assert.equal(unconfirmedApply.status, 400, 'server must require explicit confirmation in addition to approval');
  const staleTextPreview = await request(applyPath, 'POST', { ...applyBody(finalApproval.id), expectedPreviousText: 'Zwischenzeitlich geändert' });
  assert.equal(staleTextPreview.status, 409, 'a changed scene must invalidate the before/after preview');
  const staleProject = await request(applyPath, 'POST', { ...applyBody(finalApproval.id), expectedProjectUpdatedAt: '2026-12-13T11:00:00.000Z' });
  assert.equal(staleProject.status,409);
  const partialRevision = await request(applyPath, 'POST', { ...applyBody(finalApproval.id), expectedProjectUpdatedAt: undefined });
  assert.equal(partialRevision.status,409);
  const oversized = await request(applyPath, 'POST', { ...applyBody(finalApproval.id), replacementText: 'x'.repeat(12001) });
  assert.equal(oversized.status,400);
  const successfulApply = await request(applyPath, 'POST', applyBody(finalApproval.id));
  assert.equal(successfulApply.status, 200);
  const applied = await json(successfulApply);
  assert.equal(applied.applied, true);
  assert.deepEqual(applied.project,db.projects[0]);
  assert.equal(applied.project.version,2);
  assert.equal(applied.sceneVersion.snapshot.dialogueText, 'Alter Dialog', 'snapshot must preserve the pre-change scene');
  assert.equal(db.projects[0].scenes[0].dialogueText, 'Neuer, manuell geprüfter Dialog');
  assert.equal(db.continuity!.sceneVersions[0]?.snapshot && (db.continuity!.sceneVersions[0]!.snapshot as any).dialogueText, 'Alter Dialog');
  assert.equal(db.continuity!.dramaturgyApplications.length, 1, 'successful application must append an audit record');
  const replay = await request(applyPath, 'POST', applyBody(finalApproval.id));
  assert.equal(replay.status, 409, 'a decision may only be applied once');

  const eventResponse = await request(`/series/${seriesId}/events`, 'POST', {
    title: 'Die Nachricht', occurredAt: '2026-11-17T10:00:00.000Z', characterIds: ['character-a'],
  });
  assert.equal(eventResponse.status, 201);
  const event = (await json(eventResponse)).event;
  db.continuity!.events.push({...db.continuity!.events[0]});
  assert.equal((await request(`/series/${seriesId}/knowledge`,'POST',{
    characterId:'character-a',fact:'Mehrdeutige Quelle',sourceEventId:event.id,learnedAt:'2026-11-17T10:01:00.000Z',
  })).status,400);
  db.continuity!.events.pop();


  const knowledgeResponse = await request(`/series/${seriesId}/knowledge`, 'POST', {
    characterId: 'character-a', fact: 'Die Nachricht wurde empfangen.',
    sourceEventId: event.id, learnedAt: '2026-11-17T10:01:00.000Z',
  });
  assert.equal(knowledgeResponse.status, 201);
  const knowledge = (await json(knowledgeResponse)).knowledge;
  assert.equal(knowledge.sourceEventId, event.id);

  const knowledgeUpdate = await request(`/knowledge/${knowledge.id}`, 'PUT', { fact: 'Die Nachricht wurde verstanden.' });
  assert.equal(knowledgeUpdate.status, 200);

  const relationshipResponse = await request(`/series/${seriesId}/relationships`, 'POST', {
    fromCharacterId: 'character-a', toCharacterId: 'character-b', type: 'Misstrauen',
  });
  assert.equal(relationshipResponse.status, 201);
  const relationship = (await json(relationshipResponse)).relationship;
  assert.equal((await request(`/relationships/${relationship.id}`, 'PUT', { description: 'Wächst' })).status, 200);

  const locationResponse = await request(`/series/${seriesId}/locations`, 'POST', {
    name: 'Fremdes Zimmer', description: 'Fensterlos', attributes: { lighting: 'cold' },
  });
  assert.equal(locationResponse.status, 201);
  const location = (await json(locationResponse)).location;
  assert.equal((await request(`/locations/${location.id}`, 'PUT', { name: 'Hotelzimmer' })).status, 200);

  const eventUpdate = await request(`/events/${event.id}`, 'PUT', { title: 'Die unbekannte Nachricht' });
  assert.equal(eventUpdate.status, 200);

  const sceneVersionResponse = await request(`/series/${seriesId}/scene-versions`, 'POST', {
    projectId: 'project-a', sceneId: 'scene-a', note: 'Erste Fassung',
  });
  assert.equal(sceneVersionResponse.status, 201);
  const firstVersion = (await json(sceneVersionResponse)).sceneVersion;
  assert.equal(firstVersion.version, 2, 'the earlier correction snapshot occupies scene version 1');
  const secondVersionResponse = await request(`/series/${seriesId}/scene-versions`, 'POST', {
    projectId: 'project-a', sceneId: 'scene-a', note: 'Zweite Fassung',
  });
  assert.equal((await json(secondVersionResponse)).sceneVersion.version, 3);

  const typedEvent = await request(`/series/${seriesId}/events`, 'POST', { title: 'Wahre Identität', occurredAt: '2026-11-17T12:00:00.000Z', kind: 'identity_reveal', subjectCharacterId: 'character-a', canonicalValue: 'Mara Winter' });
  assert.equal(typedEvent.status, 201);
  const invalidReveal = await request(`/series/${seriesId}/events`, 'POST', { title: 'Ungültige Enthüllung', occurredAt: '2026-11-17T12:00:00.000Z', kind: 'secret_reveal', subjectCharacterId: 'character-a' });
  assert.equal(invalidReveal.status, 400, 'reveal events must include a canonical value');
  const laterEventId = (await json(typedEvent)).event.id;
  const impossibleKnowledge = await request(`/series/${seriesId}/knowledge`, 'POST', {
    characterId: 'character-a', fact: 'Kennt die Tarnidentität bereits.',
    sourceEventId: laterEventId, learnedAt: '2026-11-17T11:00:00.000Z',
  });
  assert.equal(impossibleKnowledge.status, 400, 'knowledge creation must reject a later source with a validation response');
  assert.match((await json(impossibleKnowledge)).error, /nicht vor dem auslösenden Ereignis/);

  const invalidRelink = await request(`/knowledge/${knowledge.id}`, 'PUT', { sourceEventId: laterEventId });
  assert.equal(invalidRelink.status, 400, 'changing only the source must validate the retained learning date');
  assert.equal(db.continuity!.knowledge.find(item => item.id === knowledge.id)?.sourceEventId, event.id);
  const invalidRetime = await request(`/events/${event.id}`, 'PUT', { occurredAt: '2026-11-17T10:02:00.000Z' });
  assert.equal(invalidRetime.status, 400, 'retiming a source must preserve its linked facts');
  assert.equal(db.continuity!.events.find(item => item.id === event.id)?.occurredAt, '2026-11-17T10:00:00.000Z');
  const validRelink = await request(`/knowledge/${knowledge.id}`, 'PUT', {
    sourceEventId: laterEventId, learnedAt: '2026-11-17T12:00:00.000Z',
  });
  assert.equal(validRelink.status, 200, 'a consistent source and learning date can be updated together');
  assert.equal((await json(validRelink)).knowledge.sourceEventId, laterEventId);

  const typedKnowledge = await request(`/series/${seriesId}/knowledge`, 'POST', { characterId: 'character-b', fact: 'Kennt die Tarnidentität', factType: 'identity', subjectCharacterId: 'character-a', canonicalValue: 'Mara Winter', learnedAt: '2026-11-17T12:01:00.000Z' });
  assert.equal(typedKnowledge.status, 201);

  const seriesDetail = await json(await request(`/series/${seriesId}`));
  assert.equal(seriesDetail.knowledge.length, 2);
  assert.equal(seriesDetail.relationships.length, 1);
  assert.equal(seriesDetail.locations.length, 1);
  assert.equal(seriesDetail.events.length, 2);
  assert.ok(Array.isArray(seriesDetail.semanticConflicts));
  assert.equal(seriesDetail.sceneVersions.length, 3, 'the manual correction must append a third scene snapshot');

  forceConflict = true;
  const conflict = await request(`/series/${seriesId}/locations`, 'POST', { name: 'Must not save' });
  assert.equal(conflict.status, 409, 'revision conflicts must surface as HTTP 409');
  const conflictBody = await json(conflict);
  assert.equal(conflictBody.code, 'PERSISTENCE_REVISION_CONFLICT');
  assert.equal(conflictBody.expectedRevision, 4);
  assert.equal(conflictBody.actualRevision, 5);

  const archived = await request(`/series/${seriesId}`, 'DELETE');
  assert.equal(archived.status, 200);
  assert.equal((await json(archived)).archived, true);
  assert.equal(db.continuity?.series.length, 1, 'series record must be retained');
  assert.equal(db.continuity?.knowledge.length, 2, 'knowledge must not be cascade-deleted');
  assert.equal(db.continuity?.locations.length, 1, 'failed revision writes must not leak into persisted state');
  assert.equal(db.continuity?.sceneVersions.length, 3, 'all original and correction snapshots must be retained');

  const project={...db.projects[0],id:'my-pilot',status:'Schnittbereit' as const,version:4,
    updatedAt:'2026-12-20T13:00:00.000Z',title:'Pilot',genre:'Drama',logline:'Ein Licht am Kai.',
    scenes:[{...db.projects[0].scenes[0],id:'pilot-scene',characterIds:['character-a']}]};
  db.projects.push(project);
  const pilot={id:project.id,version:project.version,updatedAt:project.updatedAt};
  const setup={title:'Das Licht am Kai',pilot};
  const before=structuredClone(db);
  assert.equal((await request('/series','POST',setup,false)).status,401);
  assert.equal((await fetch(baseUrl+'/series',{method:'POST',headers:foreignHeaders,body:JSON.stringify(setup)})).status,400);
  assert.equal((await request('/series','POST',{...setup,projectIds:['project-a']})).status,400);
  assert.equal((await request('/series','POST',{...setup,pilot:null})).status,400);
  assert.equal((await request('/series','POST',{...setup,pilot:{...pilot,version:3}})).status,409);
  assert.equal((await request('/series','POST',{...setup,pilot:{...pilot,updatedAt:'2026-12-20T12:00:00.000Z'}})).status,409);
  db.projects.push({...project,ownerId:foreign.id});
  assert.equal((await request('/series','POST',setup)).status,400);
  db.projects.pop();
  db.projects.push({...project,id:'unfinished',status:'In Produktion'});
  assert.equal((await request('/series','POST',{...setup,pilot:{...pilot,id:'unfinished'}})).status,409);
  db.projects.pop();
  forceConflict=true;
  assert.equal((await request('/series','POST',setup)).status,409);
  assert.deepEqual(db,before);
  const made=await request('/series','POST',{...setup,genre:'Falscher Wert',logline:'Unrelated form idea'});
  assert.equal(made.status,201);
  const linked=(await json(made)).series;
  assert.deepEqual(linked.projectIds,[pilot.id]);
  assert.equal(linked.ownerId,ZERO_ADMIN_PRINCIPAL.id);
  assert.equal(linked.genre,project.genre);
  assert.equal(linked.logline,project.logline);
  assert.deepEqual(db.projects,before.projects);
  const {storySupervisor:pilotReport}=await json(await request('/series/'+linked.id));
  assert.equal(pilotReport.episodeCount,1);
  assert.equal(pilotReport.characterArcs[0].appearanceCount,1);
  const after=structuredClone(db);
  assert.equal((await request('/series','POST',setup)).status,409);
  assert.deepEqual(db,after);
  assert.deepEqual(db.continuity?.events,before.continuity?.events);
  assert.deepEqual(db.continuity?.sceneVersions,before.continuity?.sceneVersions);

  const planPath = '/series/'+linked.id+'/plan';
  const planBody = { revision:0,arcs:[{title:'Ufer',beats:[
    {season:1,episode:2,text:'Ruf'}, {season:1,episode:4,text:'Stille'}, {season:2,episode:1,text:'Antwort'},
  ]}] };
  assert.equal((await request(planPath,'PUT',planBody,false)).status,401);
  const denied = await fetch(baseUrl+planPath,{method:'PUT',body:JSON.stringify(planBody),
    headers:{...headers,cookie:'zero_session=foreign-test-session'}});
  assert.equal(denied.status,404);
  assert.equal((await request('/series/'+seriesId+'/plan','PUT',planBody)).status,404);
  assert.equal((await request(planPath,'PUT',{...planBody,ownerId:'forged'})).status,400);
  assert.equal((await request(planPath,'PUT',{...planBody,revision:2})).status,409);
  assert.deepEqual(db,after);
  const added=await request(planPath,'PUT',planBody);
  assert.equal(added.status,200);
  const confirmed={...planBody,revision:1};
  assert.deepEqual(await json(added),{seriesId:linked.id,plan:confirmed});
  assert.deepEqual((await json(await request('/series/'+linked.id))).series.plan, confirmed);
  assert.deepEqual(db.projects,after.projects);
  assert.deepEqual(db.continuity?.events,after.continuity?.events);
  assert.deepEqual(db.continuity?.knowledge,after.continuity?.knowledge);
  const checkpoint=structuredClone(db);
  assert.equal((await request(planPath,'PUT',planBody)).status,409);
  forceConflict=true;
  assert.equal((await request(planPath,'PUT',confirmed)).status,409);
  assert.deepEqual(db,checkpoint);
  const batch = Array.from({length:122},(_,i)=>'owned-'+i);
  db.projects.push(...batch.map(id=>({...db.projects[0],id})));
  const long = await request('/series','POST',{title:'Langfassung',projectIds:batch.slice(0,101)});
  assert.equal(long.status,201);
  const record=(await json(long)).series;
  assert.deepEqual(record.projectIds,batch.slice(0,101));
  const path='/series/'+record.id;
  assert.equal((await request(path,'PUT',{projectIds:[...batch,batch[101]]})).status,200);
  assert.deepEqual((await json(await request(path))).series.projectIds,batch);
  const fullState=structuredClone(db);
  for (const badId of [false,null,{},'missing','']) {
    const projectIds = [...batch,badId];
    assert.equal((await request('/series','POST',{title:'Ungültig',projectIds})).status,400);
    assert.equal((await request(path,'PUT',{projectIds})).status,400);
    assert.deepEqual(db,fullState);
  }
  console.log('Continuity HTTP route, shared auth gate, revision-conflict and non-destructive archive tests passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
