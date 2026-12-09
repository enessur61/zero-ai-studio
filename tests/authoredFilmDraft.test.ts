import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileAuthoredDialogueDraft} from '../server/authoredFilmDraft.ts';
import {assertAuthoredFilmPlan} from '../lib/authoredScenePlan.ts';
import {resolveProductionSpecification,assertSupportedProductionSpecification} from '../lib/productionSpecification.ts';
import {directorSceneCount} from '../server/filmDirectorProduction.ts';
import {resolveFilmDirectorDraft} from '../server/offlineFilmDraft.ts';
import {sceneSpeechText} from '../lib/sceneSpeech.ts';
import {planDirectorCastVoices} from '../src/zero/memory/directorCastVoices.ts';
import {GEMINI_CAST_VOICES} from '../lib/sceneSpeech.ts';
const prompt=`Erstelle einen fotorealistischen, cineastischen KI-Kurzfilm mit dem Titel \u201eDie letzte Nachricht\u201c.\n\nGesamtdauer: 20 Sekunden.\n\nZwei erwachsene Charaktere begegnen sich nachts auf einem regnerischen Bahnhof.\n\nSzene 1: Der Mann blickt die Frau emotional an und sagt: \u201eIch dachte, du kommst nicht mehr.\u201c\n\nSzene 2: Die Frau l\u00e4chelt erleichtert und antwortet: \u201eIch w\u00fcrde dich niemals zur\u00fccklassen.\u201c\n\nVerteile die Gesamtdauer gleichm\u00e4\u00dfig auf beide Szenen.\n\nNat\u00fcrliche emotionale deutsche Mehrstimmen, realistische Mimik, echte KI-Bewegungen, Lippensynchronisation, konsistente Charaktere und cineastische Kameraf\u00fchrung.\n\nHochformat 9:16, Full HD, MP4 mit synchronisiertem Ton.\n\nAusschlie\u00dflich kostenlose Modelle verwenden. Keine kostenpflichtigen Alternativen, keine Modellgewichts-Downloads und keine Standbilder als Ersatz f\u00fcr KI-Videoclips. Bei fehlenden Ressourcen vorhandene Ergebnisse speichern und die Produktion sicher unterbrechen.`;
const compile=(idea=prompt,allowNewCast=true)=>{let i=0;return compileAuthoredDialogueDraft({idea,durationSec:20,fullClipMode:true,cast:[],allowNewCast,makeId:()=>`char-${++i}`,now:'2026-12-09T20:00:00Z'});};
test('actual failed live prompt compiles exactly two ten-second scenes, dialogue only, with distinct roles',()=>{
  const result=compile()!;assert.ok(result);const {draft,added,roleIds}=result;
  assert.equal(draft.title,'Die letzte Nachricht');assert.equal(directorSceneCount(20,true,prompt),2);
  assert.deepEqual(draft.scenes.map(s=>s.durationSec),[10,10]);
  assert.deepEqual(draft.scenes.map(s=>sceneSpeechText(s as Parameters<typeof sceneSpeechText>[0])),['Ich dachte, du kommst nicht mehr.','Ich w\u00fcrde dich niemals zur\u00fccklassen.']);
  assert.equal(added.length,2);assert.notEqual(added[0].id,added[1].id);assert.notEqual(added[0].voiceName,added[1].voiceName);
  assert.ok(draft.scenes.every(s=>s.narrationText===''&&s.location==='Regnerischer Bahnhof'&&s.soundCue==='Leiser Regen'&&s.timeOfDay==='Nacht'));
  const scenes=draft.scenes as Parameters<typeof assertAuthoredFilmPlan>[1];assertAuthoredFilmPlan(prompt,scenes,20,10,roleIds);
  const plan=planDirectorCastVoices({speakers:added.map(c=>c.id),cast:added,history:[],catalog:GEMINI_CAST_VOICES,narratorVoice:'Charon'});
  assert.equal(new Set(plan.voices.values()).size,2);
});
test('scene durations are not competing film durations; actual contradictory totals still stop',()=>{
  const timed=prompt.replace('Szene 1:', 'Szene 1 - 10 Sekunden:').replace('Szene 2:', 'Szene 2 - 10 Sekunden:');
  assert.equal(resolveProductionSpecification(timed,80).durationSec,20);
  assert.deepEqual(compile(timed)!.draft.scenes.map(s=>s.durationSec),[10,10]);
  assert.throws(()=>assertSupportedProductionSpecification(resolveProductionSpecification(timed.replace('Gesamtdauer: 20','Gesamtdauer: 24'),80)),/Filml|Dauer|dauer/);
  assert.throws(()=>assertSupportedProductionSpecification(resolveProductionSpecification(prompt.replace('20 Sekunden','16 Sekunden'),80)),/20.*1200/);
});
test('old wrong four-shot project, wrong narrator text, and reused speaker identities fail before media',()=>{
  const result=compile()!,scenes=result.draft.scenes as Parameters<typeof assertAuthoredFilmPlan>[1];
  assert.throws(()=>assertAuthoredFilmPlan(prompt,Array.from({length:4},()=>({durationSec:5,narrationText:'Erstelle einen Film'})),20,10),/Szenenplan/);
  assert.throws(()=>assertAuthoredFilmPlan(prompt,[{...scenes[0],speechTurns:[{speakerId:'narrator',text:'Ich dachte, du kommst nicht mehr.'}]},scenes[1]],20,10),/Sprecherrolle/);
  assert.throws(()=>assertAuthoredFilmPlan(prompt,[scenes[0],{...scenes[1],characterIds:scenes[0].characterIds,speechTurns:[{speakerId:scenes[0].speechTurns![0].speakerId,text:scenes[1].speechTurns![0].text}]}],20,10),/Figurenrollen/);
  assert.equal(compile(prompt,false),undefined);
});
test('strict media cannot silently fall back to a malformed offline screenplay',async()=>{
  await assert.rejects(resolveFilmDirectorDraft({idea:prompt,genre:'Filmisch',targetDurationSec:20,fullClipMode:true},false,async()=>{throw Error('text model refused');}),/Kein Offline-Ersatzdrehbuch/);
});
