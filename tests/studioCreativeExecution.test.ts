import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { executeProjectText, projectTextCommand, projectTextSources, readProjectTextPackage } from '../src/zero/studio/projectTextDelivery.ts';
import { prepareProjectReview, advanceProjectReview, verifiedStudioDelivery, listVerifiedStudioDeliveries, presentStudioCreative,
  listStudioWorkspaceTasks, controlStudioWorkspaceTask } from '../src/zero/kernel/projectReviewScheduler.ts';
import { materializeStudioDelivery, readStudioWorkspaceTasks } from '../src/zero/studio/localArtifactShelf.ts';
import { studioToolAcceptsArtifact } from '../src/zero/intelligence/studioToolEngine.ts';
import type { AutomationRun, FilmScene, StudioProject } from '../src/types/zero.ts';

const now = '2026-12-12T01:00:00Z';
const scene: FilmScene = { id: 's1', index: 1, title: 'Nacht', durationSec: 8, cameraMovement: 'Statisch', location: 'Bahnhof', timeOfDay: 'Nacht', characterIds: ['mara'], narrationText: '', dialogueText: 'Der letzte Zug', speechTurns: [{ speakerId: 'mara', text: 'Der letzte Zug', } ], subtitleText: 'Der letzte Zug', soundCue: 'Schritte', imagePrompt: 'Spannung im Bahnhof', videoPrompt: 'Langsame Fahrt', imageUrl: 'data:image/png;base64,private', audioDataUrl: 'data:audio/wav;base64,private', status: 'Entwurf' };
const project: StudioProject = { id: 'p', ownerId: 'owner', title: 'Nachtzug', logline: '', genre: 'Thriller', version: 3, updatedAt: now, createdAt: now, targetDurationSec: 8, concept: 'Spannung', story: 'Ein Zug', screenplay: 'Mara wartet am Bahnhof.', characterIds: ['mara'], scenes: [scene], assets: [], snapshots: [], status: 'Konzept' };
const command = 'Workflow: ["Ersetzen: 1\\n[\\"wartet\\",\\"läuft\\"]","JSON: 2","Suche: Bahnhof"]';
function start(query = command, source = project) { const run = prepareProjectReview([], source, 'owner', 'job', now, 'studio-text-v1', undefined, query); assert.ok(run); return run; }
const state = (run: AutomationRun, source = project) => ({ automationRuns: [run], projects: [source], memories: [] });
async function advance(run: AutomationRun, source = project) { const next = await advanceProjectReview(JSON.parse(JSON.stringify(state(run, source))), now); assert.ok(next); return next; }
async function finish(run = start(), source = project) { for (let i=0;i<4 && ['geplant','läuft'].includes(run.status);i++) run=await advance(run,source); assert.equal(run.status,'abgeschlossen'); return run; }

test('closed text command uses only bounded project sources and never changes originals', async () => {
  const original=structuredClone(project);
  for (const invalid of ['Musik: 4 s Ruhe','Bild: alle png','Paket: ["JSON: 2","JSON: 1"]','JSON: 8','Workflow: ["JSON: 2","JSON: 8"]','execute arbitrary code']) assert.equal(projectTextCommand(invalid),undefined);
  const sources=projectTextSources(project); assert.equal(sources.length,4); assert.ok(!sources[1].text.includes('base64'));
  const bundle=readProjectTextPackage(await executeProjectText(project,command));
  assert.equal(bundle.files.length,3); assert.ok(bundle.files[0].text.includes('Mara läuft'));
  assert.equal(JSON.parse(bundle.files[1].text).scenes[0].id,'s1');
  assert.ok(bundle.files[2].text.includes('Bahnhof'));
  assert.deepEqual(project,original);
  assert.equal(await executeProjectText(project,command),await executeProjectText(project,command));
});
test('durable job releases exact package only after quality step, with verified client bytes', async () => {
  const partial=await advance(start()); assert.equal(partial.status,'läuft'); assert.ok(partial.steps[0].artifact);
  assert.deepEqual(listVerifiedStudioDeliveries(state(partial),'owner'),[]);
  assert.ok(presentStudioCreative(partial,project).steps.every(s=>!s.artifact && !s.checkpointDigest));
  assert.equal(presentStudioCreative(partial,project).execution?.query,undefined);
  const final=await finish(partial), delivery=verifiedStudioDelivery(final,project,'owner')!; assert.ok(delivery);
  const [summary]=listVerifiedStudioDeliveries(state(final),'owner'); assert.ok(summary);
  const [file]=await materializeStudioDelivery(summary,delivery);
  assert.equal(file.format,'json'); assert.equal(file.sha256,createHash('sha256').update(Buffer.from(await file.blob.arrayBuffer())).digest('hex'));
  assert.equal(readProjectTextPackage(await file.blob.text()).files.length,3);
  assert.equal(readStudioWorkspaceTasks(listStudioWorkspaceTasks(state(final),'owner'))[0].totalSteps,2);
  assert.equal(prepareProjectReview([final],project,'owner','other',now,'studio-text-v1',undefined,command),final);
  assert.ok(!studioToolAcceptsArtifact('memory.research',final.steps[0].artifact));
});
test('source and command drift at identical revision, cross-owner, and forged checkpoints fail closed', async () => {
  const final=await finish(); const changed={...project,screenplay:'Unterschiedliche Quelle'};
  assert.equal(verifiedStudioDelivery(final,changed,'owner'),undefined);
  assert.equal(verifiedStudioDelivery(final,project,'foreign'),undefined);
  assert.equal(verifiedStudioDelivery({...final,id:'copy'},project,'owner'),undefined);
  assert.equal(verifiedStudioDelivery({...final,execution:{...final.execution!,query:'JSON: 2'}},project,'owner'),undefined);
  const partial=await advance(start()); assert.equal((await advance(partial,changed)).status,'fehler');
  const broken=structuredClone(partial); broken.steps[0].artifact!.text=broken.steps[0].artifact!.text.replace('Mara läuft','Mara springt');
  assert.equal((await advance(broken)).status,'fehler');
  assert.equal(verifiedStudioDelivery({...final,steps:[final.steps[0],{...final.steps[1],checkpointDigest:undefined}]},project,'owner'),undefined);
});
test('explicit retry retains verified text bytes, rebinds to successor, never mutates original run', async () => {
  const partial=await advance(start()), before=structuredClone(partial), row=listStudioWorkspaceTasks(state(partial),'owner')[0];
  const cancelled=controlStudioWorkspaceTask(state(partial),'owner',partial.id,row.revision,'cancel','unused',now)!; assert.ok(cancelled);
  const stopped={...state(partial),automationRuns:cancelled.automationRuns};
  const row2=listStudioWorkspaceTasks(stopped,'owner')[0]; assert.equal(row2.recovery?.retainedSteps,1);
  const retried=controlStudioWorkspaceTask(stopped,'owner',partial.id,row2.revision,'retry','successor',now)!; assert.ok(retried);
  const next=retried.automationRuns.find(run=>run.id==='successor')!;
  assert.equal(next.steps[0].artifact?.text,partial.steps[0].artifact?.text); assert.notEqual(next.steps[0].checkpointDigest,partial.steps[0].checkpointDigest);
  assert.ok(verifiedStudioDelivery(await finish(next),project,'owner')); assert.deepEqual(partial,before);
});
test('unsafe file names, duplicate files, bad JSON and over-limit packages are rejected', async () => {
  const text=await executeProjectText(project,'JSON: 2'), parsed=readProjectTextPackage(text);
  for (const files of [[{...parsed.files[0],fileName:'../x.json'}],[{...parsed.files[0],fileName:'script.js'}],[{...parsed.files[0],text:'not JSON'}],[parsed.files[0],parsed.files[0]],[{...parsed.files[0],text:'"'+'a'.repeat(50*1024)+'"'}]]) assert.throws(()=>readProjectTextPackage(JSON.stringify({...parsed,files})));
});

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const imageProject: StudioProject = { ...project, assets: [{ id: 'img', type: 'image', title: 'Original', modelId: 'original', url: png, createdAt: now }] };
const imageCommand = 'Archivbild: img';
function startImage(source = imageProject) { const run = prepareProjectReview([], source, 'owner', 'imagejob', now, 'studio-image-reuse-v1', undefined, imageCommand); assert.ok(run); return run; }

test('persistent image job stores only a small receipt and verifies the exact original bytes', async () => {
  const { readProjectImagePin, materializeProjectImagePin } = await import('../src/zero/studio/projectImageDelivery.ts');
  const original=structuredClone(imageProject), partial=await advance(startImage(),imageProject);
  assert.equal(partial.status,'läuft'); assert.deepEqual(listVerifiedStudioDeliveries(state(partial,imageProject),'owner'),[]);
  assert.ok(partial.steps[0].artifact!.text.length<512); assert.ok(!partial.steps[0].artifact!.text.includes('base64'));
  const final=await finish(partial,imageProject), delivery=verifiedStudioDelivery(final,imageProject,'owner')!; assert.ok(delivery);
  assert.equal(delivery.kind,'studio-image-reuse-v1'); const [summary]=listVerifiedStudioDeliveries(state(final,imageProject),'owner');
  assert.equal(readStudioWorkspaceTasks(listStudioWorkspaceTasks(state(final,imageProject),'owner'))[0].totalSteps,2);
  const [file]=await materializeStudioDelivery(summary,delivery);
  const pin=readProjectImagePin(await file.blob.text()), blob=await materializeProjectImagePin(imageProject,pin);
  assert.equal(blob.type,'image/png'); assert.equal(pin.byteLength,blob.size);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),Buffer.from(png.split(',')[1],'base64'));
  assert.equal(pin.sha256,createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex'));
  assert.deepEqual(imageProject,original); assert.equal(prepareProjectReview([final],imageProject,'owner','other',now,'studio-image-reuse-v1',undefined,imageCommand),final);
  assert.ok(!studioToolAcceptsArtifact('text.workbench',final.steps[0].artifact));
});
test('archive image receipt rejects same-revision byte substitution, ambiguous IDs and nonlocal sources', async () => {
  const { readProjectImagePin, materializeProjectImagePin } = await import('../src/zero/studio/projectImageDelivery.ts');
  const final=await finish(startImage(),imageProject), pin=readProjectImagePin(final.steps[0].artifact!.text);
  const bytes=Buffer.from(png.split(',')[1],'base64'); bytes[45]^=1;
  const changed={...imageProject,assets:[{...imageProject.assets[0],url:'data:image/png;base64,'+bytes.toString('base64')}]};
  assert.equal(verifiedStudioDelivery(final,changed,'owner'),undefined);
  assert.equal(verifiedStudioDelivery(final,imageProject,'foreign'),undefined);
  await assert.rejects(materializeProjectImagePin(changed,pin),/geändert/);
  const partial=await advance(startImage(),imageProject); assert.equal((await advance(partial,changed)).status,'fehler');
  for (const assets of [[],[...imageProject.assets,...imageProject.assets], [{...imageProject.assets[0],url:'https://example.test/a.png'}], [{...imageProject.assets[0],url:png.replace('image/png','image/jpeg')}], [{...imageProject.assets[0],url:png.slice(0,-3)+'h=='}]]) {
    const source={...imageProject,assets};
    assert.equal(prepareProjectReview([],source,'owner','imagejob',now,'studio-image-reuse-v1',undefined,imageCommand),undefined);
    await assert.rejects(materializeProjectImagePin(source,pin));
  }
  const controller=new AbortController(); controller.abort(); await assert.rejects(materializeProjectImagePin(imageProject,pin,controller.signal),{name:'AbortError'});
});
test('image checkpoint recovery rebinds the receipt; client refuses wrong package subtype', async () => {
  const partial=await advance(startImage(),imageProject), row=listStudioWorkspaceTasks(state(partial,imageProject),'owner')[0];
  const cancelled=controlStudioWorkspaceTask(state(partial,imageProject),'owner',partial.id,row.revision,'cancel','unused',now)!;
  const stopped={...state(partial,imageProject),automationRuns:cancelled.automationRuns};
  const retry=controlStudioWorkspaceTask(stopped,'owner',partial.id,listStudioWorkspaceTasks(stopped,'owner')[0].revision,'retry','successor',now)!;
  const next=retry.automationRuns.find(run=>run.id==='successor')!;
  assert.equal(next.steps[0].artifact?.text,partial.steps[0].artifact?.text); assert.notEqual(next.steps[0].checkpointDigest,partial.steps[0].checkpointDigest);
  const final=await finish(next,imageProject), delivery=verifiedStudioDelivery(final,imageProject,'owner')!;
  const wrong={...delivery,kind:'studio-text-v1' as const};
  const summary={...wrong,files:wrong.files.map(({text,...info})=>info)};
  await assert.rejects(materializeStudioDelivery(summary,wrong));
});

test('scene working copies retain role performance and reject changed or invalid role metadata', async () => {
  const withRole: StudioProject = { ...project, scenes: [{ ...scene, speechTurns: [{ speakerId: 'mara', text: 'Der letzte Zug', geminiVoice: 'Kore' as const, performance: 'actor-quiet' as const }] }] };
  const final=await finish(start('JSON: 2',withRole),withRole);
  const bundle=readProjectTextPackage(final.steps[0].artifact!.text);
  assert.equal(JSON.parse(bundle.files[0].text).scenes[0].speechTurns[0].performance,'actor-quiet');
  const changed=structuredClone(withRole); changed.scenes[0].speechTurns![0].performance='actor-urgent';
  assert.equal(verifiedStudioDelivery(final,changed,'owner'),undefined);
  const invalid=structuredClone(withRole); invalid.scenes[0].speechTurns![0].speakerId='';
  assert.equal(prepareProjectReview([],invalid,'owner','other',now,'studio-text-v1',undefined,'JSON: 2'),undefined);
});

test('ambiguous project identity cannot publish, resume or advance local studio work', async () => {
  const run = start();
  const task = listStudioWorkspaceTasks(state(run),'owner')[0];
  for (const collision of [structuredClone(project), { ...project, ownerId:'foreign' }]) {
    const ambiguous = { ...state(run), projects:[project, collision] };
    assert.deepEqual(listStudioWorkspaceTasks(ambiguous,'owner'), []);
    assert.equal(controlStudioWorkspaceTask(ambiguous,'owner',run.id,task.revision,'resume','unused',now), undefined);
    const failed = await advanceProjectReview(ambiguous,now);
    assert.equal(failed?.status,'fehler');
    assert.ok(failed?.steps.every(step => step.artifact === undefined));
  }
});
test('duplicate run identities cannot be controlled or replayed and do not overwrite unrelated work', async () => {
  const run = start();
  const task = listStudioWorkspaceTasks(state(run),'owner')[0];
  for (const collision of [structuredClone(run), { ...run, execution:{ ...run.execution!, ownerId:'foreign' } }]) {
    const ambiguous = { ...state(run), automationRuns:[run,collision] };
    assert.deepEqual(listStudioWorkspaceTasks(ambiguous,'owner'), []);
    assert.equal(controlStudioWorkspaceTask(ambiguous,'owner',run.id,task.revision,'cancel','unused',now), undefined);
    assert.equal(await advanceProjectReview(ambiguous,now), undefined);
    assert.equal(prepareProjectReview(ambiguous.automationRuns,project,'owner','other',now,'studio-text-v1',undefined,command), undefined);
    const other = { ...start(), id:'unique' };
    const advanced = await advanceProjectReview({ ...ambiguous, automationRuns:[other,run,collision] },now);
    assert.equal(advanced?.id,other.id);
  }
});
