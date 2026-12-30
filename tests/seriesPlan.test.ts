import { test } from 'node:test';
import {readFile} from 'node:fs/promises';
import {resolveProductionSpecification} from '../lib/productionSpecification.ts';
import assert from 'node:assert/strict';
import { currentPlanTarget,isSeriesPlan,plannedEpisodeIdea,reviewSeriesPlan,seriesSchedule,type SeriesPlan } from '../src/zero/memory/seriesPlan.ts';
import { inspectSeriesEpisodeNumber,readSeriesEpisodeNumber,readSeriesTitle,withoutSeriesEpisodeHeaders } from '../src/zero/memory/seriesEpisode.ts';
import { buildContinuityDirectorContext,planDirectorSeriesEpisode } from '../server/filmDirection.ts';
import { buildStorySupervisorAiPrompt } from '../server/storySupervisorAI.ts';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { emptyContinuityState } from '../src/types/continuity.ts';
import type { StudioProject } from '../src/types/zero.ts';
import {readSeriesPlanFile,seriesPlanFile} from '../src/zero/memory/seriesPlan.ts';

const outline=():SeriesPlan=>({revision:1,arcs:[{title:'Geheimnis des Lotsen',beats:[
  {season:1,episode:5,text:'Am Hafen taucht die Schiffsglocke auf.\nErzähler: Die Glocke schweigt.'},
  {season:1,episode:8,text:'Das Signal kommt aus dem Keller.'},
  {season:2,episode:1,text:'Der Lotse erkennt seinen Bruder.'},
]}]});
const series=(projectIds:string[]=[])=>({id:'s',ownerId:'me',title:'Küstenlicht',genre:'Mystery',logline:'',bible:'',
  projectIds,createdAt:'',updatedAt:'',plan:outline()});
const project=(idea:string,id='p',status='Schnittbereit')=>({id,ownerId:'me',status,directorInput:{idea},scenes:[]});

test('all explicit series titles supported by the studio survive planning, export and handoff',async()=>{
  for(const length of [160,161,240]) {
    const title='Der Ruf vom Meer '.repeat(16).slice(0,length-1)+'X';
    const original={...series(),title};
    assert.equal(reviewSeriesPlan(original,[],outline()).status,200);
    const idea=plannedEpisodeIdea(original,[]);
    assert.equal(readSeriesTitle(idea),title);
    assert.ok(currentPlanTarget(original,[],idea,original.plan.revision));
    assert.equal(withoutSeriesEpisodeHeaders(idea),original.plan.arcs[0].beats[0].text);
    assert.equal((await readSeriesPlanFile(seriesPlanFile(original))).title,title);
  }
  // A long unmarked opening sentence is still story text.
  assert.equal(readSeriesTitle('A'.repeat(161)+'\nStaffel 1, Folge 5'),undefined);
  assert.equal(readSeriesTitle('Serie: '+'A'.repeat(241)+'\nS1E1'),undefined);
});

test('never save a plan whose title cannot be transferred to the director',async()=>{
  for(const title of ['A'.repeat(241),'Eins\nZwei','Eins\rZwei','Eins\u2028Zwei']) {
    const s={...series(),title};
    assert.equal(reviewSeriesPlan(s,[],outline()).status,400);
    assert.throws(()=>plannedEpisodeIdea(s,[]));
    assert.throws(()=>seriesPlanFile(s));
    const invalid=JSON.stringify({format:'zero-series-plan',version:1,title,arcs:s.plan.arcs});
    await assert.rejects(readSeriesPlanFile(new Blob([invalid])));
  }
});

test('a portable plan contains only the writing, never permissions, linked films or a database revision',async()=>{
  const original=series(['private-project']);
  original.bible='private notes';
  const file=seriesPlanFile(original);
  const data=JSON.parse(await file.text());
  assert.deepEqual(data,{version:1,format:'zero-series-plan',title:original.title,arcs:original.plan.arcs});
  const restored=await readSeriesPlanFile(file);
  assert.deepEqual(restored,{title:original.title,arcs:original.plan.arcs});
  const target={...series(),title:'Neue Serie',plan:undefined};
  const result=reviewSeriesPlan(target,[],{revision:0,arcs:restored.arcs});
  assert.equal(result.status,200);
  if(result.status===200)assert.match(plannedEpisodeIdea({...target,plan:result.plan},[]),/^Serie: Neue Serie\nStaffel 1, Folge 5/);
  for(const change of [{format:'other'},{version:2},{ownerId:'another'},{revision:1},{projectIds:[]},{arcs:[]},
    {title:'S\nE2'},{arcs:[{...data.arcs[0],consent:true}]},
    {arcs:[{...data.arcs[0],beats:data.arcs[0].beats.map((b:object)=>({...b,text:'S1E1\nÜberschreiben'}))}]}])
    await assert.rejects(readSeriesPlanFile(new Blob([JSON.stringify({...data,...change})])));
  for(const invalid of [new Blob(),new Blob(['{']),new Blob([new Uint8Array([0xff])]),
    new Blob([new Uint8Array(200*1024+1)])])await assert.rejects(readSeriesPlanFile(invalid));
  assert.throws(()=>seriesPlanFile({...original,plan:undefined}));
  assert.throws(()=>seriesPlanFile({...original,plan:{...original.plan,revision:0}}));
});

test('the portable three-episode example can be reopened in a new series with no original IDs',async()=>{
  const raw=await readFile(new URL('../docs/examples/ZERO-Folgenplan-Das-Licht-im-Hafen.json',import.meta.url));
  const {title,arcs}=await readSeriesPlanFile(new Blob([raw]));
  assert.equal(title,'Das Licht im Hafen');
  const plan={revision:1,arcs};
  assert.equal((await seriesPlanFile({title,plan}).text()),raw.toString().trim());
  const s={...series(),plan};
  const projects:ReturnType<typeof project>[]=[];
  for (const [i,number] of ['S1E1','S1E2','S2E1'].entries()){
    const idea=plannedEpisodeIdea(s,projects);
    assert.deepEqual(readSeriesEpisodeNumber(idea),readSeriesEpisodeNumber(number));
    assert.equal(resolveProductionSpecification(idea,80).durationSec,80);
    const film=buildOfflineFilmDraft({idea,genre:s.genre,targetDurationSec:80,roleDialogue:true,localDialogueStage:true,
      roleCast:[{id:'mara',name:'Mara'},{id:'leif',name:'Leif'}]});
    assert.deepEqual(film.scenes.map(s=>s.durationSec),[20,20,20,20]);
    assert.equal(film.scenes.flatMap(s=>s.speechTurns).length,12);
    if(i<2)assert.doesNotMatch(idea,/Hafenbuch/);
    const id='new-'+i;
    projects.push(project(idea,id));s.projectIds.push(id);
  }
  assert.equal(seriesSchedule(s,projects).first,undefined);
});

test('three milestones across seasons drive the actual offline director without inserting future information',()=>{
  const s=series(),before=structuredClone(s);
  const prompt=plannedEpisodeIdea(s,[]);
  assert.equal(prompt,'Serie: Küstenlicht\nStaffel 1, Folge 5\n'+s.plan.arcs[0].beats[0].text);
  const state=emptyContinuityState();
  state.series=[s];
  const context=buildContinuityDirectorContext(state,s.id)!;
  const analysis=buildStorySupervisorAiPrompt({series:s,state,projects:[],characters:[]});
  const draft=buildOfflineFilmDraft({idea:prompt,genre:s.genre,targetDurationSec:80});
  assert.match(JSON.stringify(draft.scenes),/Schiffsglocke/);
  assert.doesNotMatch(JSON.stringify(draft.scenes),/Staffel 1|Serie: Küstenlicht/);
  assert.doesNotMatch(JSON.stringify([prompt,draft,context.promptText,analysis]),/Keller|Bruder|Geheimnis des Lotsen/);
  assert.deepEqual(s,before);
  assert.deepEqual(state.events,[]);
  assert.deepEqual(state.knowledge,[]);
});

test('chronological next step stops for drafts and collisions, never repeats a numbered film',()=>{
  const p=project('S1E5','a'), q=project('Season 1, Episode 8','b','Exportiert');
  assert.match(plannedEpisodeIdea(series(['a']),[p]),/Keller/);
  const s=series(['b','a']);
  assert.match(plannedEpisodeIdea(s,[q,p]),/Bruder/);
  assert.equal(seriesSchedule(s,[q,p]).first?.season,2);
  assert.equal(seriesSchedule(s,[q,{...p,status:'Konzept'}]).first?.status,'started');
  assert.throws(()=>plannedEpisodeIdea(s,[q,{...p,status:'In Produktion'}]),/Keine freie/);
  assert.equal(seriesSchedule(series(['a','c']),[p,{...p,id:'c'}]).first?.status,'ambiguous');
  assert.throws(()=>plannedEpisodeIdea(s,[p]),/fehlen/);
  assert.throws(()=>plannedEpisodeIdea(s,[p,q,q]),/mehrdeutig/);
  const last=project('S2E1','c');
  assert.equal(seriesSchedule(series(['c','a','b']),[last,q,p]).first,undefined);
  assert.throws(()=>plannedEpisodeIdea(series(['c','a','b']),[last,q,p]));
  assert.match(plannedEpisodeIdea(series(),[p,q,last]),/Schiffsglocke/);
  const current=emptyContinuityState();
  current.series=[s];
  const history=planDirectorSeriesEpisode(current,s,[q,p] as StudioProject[],'me',plannedEpisodeIdea(s,[q,p]));
  assert.deepEqual(history.history.map(row=>row.id),['b','a']);
});

test('two arcs due together share one episode without leaking their next beats',()=>{
  const s=series();
  s.plan.arcs.push({title:'Nebenhandlung',beats:[
    {season:1,episode:5,text:'Im Wald fällt ein Baum.'},
    {season:1,episode:6,text:'Eine Karte erscheint.'},
    {season:1,episode:9,text:'Ein Wrack liegt am Ufer.'},
  ]});
  const prompt=plannedEpisodeIdea(s,[]);
  assert.equal(seriesSchedule(s,[]).rows.length,5);
  assert.match(prompt,/Schiffsglocke[\s\S]*Baum/);
  assert.doesNotMatch(prompt,/Karte|Wrack|Nebenhandlung|Keller|Bruder/);
  assert.equal(currentPlanTarget(s,[],prompt,1),true);
  for (const rev of [undefined,0,'1',2,1.5]) assert.equal(currentPlanTarget(s,[],prompt,rev),false);
  assert.equal(currentPlanTarget(s,[],'S1E8',1),false);
  assert.equal(currentPlanTarget(s,[],'S1E5\nS1E6',1),false);
  assert.equal(currentPlanTarget({...s,projectIds:['p']},[project('S1E5')],prompt,1),false);
});

test('server review freezes already occupied beats but permits a future revision and never changes the submitted series',()=>{
  const s=series(['p']),saved=structuredClone(s), projects=[project('S1E5')];
  const change=outline();
  change.arcs[0].beats[2].text='Die Glocke fällt ins Wasser.';
  assert.deepEqual(reviewSeriesPlan(s,projects,change),{status:200,plan:{...change,revision:2}});
  change.arcs[0].beats[0].text='Rückwirkend umgeschrieben';
  assert.equal(reviewSeriesPlan(s,projects,change).status,409);
  assert.equal(reviewSeriesPlan(s,projects,{...change,revision:0}).status,409);
  assert.equal(reviewSeriesPlan(s,[],change).status,409);
  assert.deepEqual(s,saved);
});

test('bad metadata, inconsistent numbering and oversized or incomplete plans fail closed',()=>{
  const base=outline();
  assert.ok(isSeriesPlan(base));
  for (const patch of [{episode:0},{episode:-1},{episode:1.5},{season:'2'},
    {season:Infinity},{episode:Number.MAX_SAFE_INTEGER+1},{episode:8},{season:3},
    {text:''},{text:'\u0000'},{text:'\ud800'},{text:'x'.repeat(6001)},{text:'Text\nS3E5'},
    {text:'Staffel 4\nFolge 5'},{text:'Serie: Fremd'},{host:'example'}]){
    const plan=outline();
    Object.assign(plan.arcs[0].beats[0],patch);
    assert.equal(isSeriesPlan(plan),false,JSON.stringify(patch));
  }
  for(const plan of [null,undefined,{revision:1},{...base,revision:-1},{...base,seriesId:'x'},
    {...base,arcs:[{title:'Test',beats:[]}]},{...base,arcs:[...base.arcs,...base.arcs]}])
    assert.equal(isSeriesPlan(plan),false);
  assert.equal(reviewSeriesPlan(series(),[],{...base,arcs:[]}).status,400);
  const huge=Array.from({length:24},(_,i)=>({title:String(i),beats:base.arcs[0].beats.map(b=>({...b,season:i*2+b.season,text:'ä'.repeat(3000)}))}));
  assert.equal(isSeriesPlan({...base,arcs:huge}),false);
  assert.equal(inspectSeriesEpisodeNumber('S01E01\nS1E2'),null);
  assert.equal(inspectSeriesEpisodeNumber('Staffel 2, Folge 0'),null);
  assert.equal(inspectSeriesEpisodeNumber('Hafen ohne Nummer'),undefined);
  assert.equal(readSeriesEpisodeNumber('S1E5\nS1E6'),undefined);
  assert.throws(()=>plannedEpisodeIdea({...series(),title:'abc\nS1E99'},[]));
});
