import assert from 'node:assert/strict';
import test from 'node:test';
import { animeTreatment, directAnimeShot, directionDocument, filmStyleNames, directorClipRequirement, planFilmDirection } from '../src/zero/compiler/cinematicShots.ts';
import { applyFilmStyle, detectFilmStyleIntent, FILM_STYLES, sceneFilmStyles } from '../lib/filmStyleIntent.ts';
import { resolveProductionSpecification as spec } from '../lib/productionSpecification.ts';
import { applyDirectorCameraDirection, assertDirectorMotionPlan, buildDirectorModelPrompt } from '../lib/directorMotionPrompt.ts';
import { prepareDirectorPerformancePrompt } from '../lib/clipQuality.ts';
import { zeroGpuArguments } from '../lib/zeroGpuContracts.ts';
import { prepareWorkspaceFilmRun } from '../src/zero/workspace/workspaceFilmRun.ts';
import { craneDraft } from '../src/zero/workspace/FilmDirectionPanel.tsx';
import { compileDesignedShots } from '../server/authoredFilmDraft.ts';

const needsAnimeClips=(text:string,settings:ReturnType<typeof spec>)=>Boolean(directorClipRequirement(text,settings));
const intent=detectFilmStyleIntent('Eigene japanische Animes');
const args={dataFilm:false,dataNarration:false,characters:[],allowPublicMedia:false};
test('deciding style does not grant consent, start synthesis or turn the request into a local storyboard',()=>{
  const text='Produziere einen hochwertigen eigenen japanischen Anime, keine billige 3D-Animation.';
  assert.equal(needsAnimeClips(text,spec(text)),true);
  assert.throws(()=>prepareWorkspaceFilmRun(text,80,args),/Freigabe|Medienfreigabe/);
  const strict=prepareWorkspaceFilmRun(text,80,{...args,allowPublicMedia:true});
  assert.equal(strict.fullClipMode,true);
  assert.equal(needsAnimeClips('Kein Anime, nur Zeichentrick',spec('Kein Anime, nur Zeichentrick')),false);
  for(const a of ['Anime, kein lokales Storyboard','Anime. Nao sagt „Lokales Storyboard“.','Anime.\nDialog [Lea]: Lokales Storyboard.',
    'Keine billige Animation. Ein Ritter rennt.', 'Hochwertiger Realfilm', 'Kinoreif', 'Film ohne Standbilder',
    'Anime. Ich will kein billiges lokales Storyboard.', 'Ich will nicht so ein billig animiertes Video.']){
    assert.equal(needsAnimeClips(a,spec(a)),true,a);
  }
  assert.equal(needsAnimeClips('Lokales Storyboard für einen Anime',spec('Lokales Storyboard für einen Anime')),false);
  for(const a of ['Lokales Storyboard für einen hochwertigen Realfilm', 'Sie sagt „Ohne Standbilder“.', 'Ein Film, keine Kinoqualität erforderlich.']){
    assert.equal(directorClipRequirement(a,spec(a)),undefined,a);
  }
  assert.equal(planFilmDirection('Eine leere Straße',80),undefined);
});

test('each shot is a separate interval with a suitable treatment and no copied speaker text',()=>{
  const plan=planFilmDirection(craneDraft.idea,20)!;
  assert.equal(plan.total,8);
  assert.equal(plan.spec.durationSec,80);
  assert.deepEqual(plan.shots.map(s=>s.start),[0,10,20,30,40,50,60,70]);
  assert.deepEqual(plan.shots.map(s=>s.treatment?.beat),['place','detail','reaction','action','action','speech','detail','place']);
  assert.match(plan.shots[7].treatment!.light,/night/);
  assert.match(plan.shots[0].treatment!.light,/sun/);
  assert.ok(plan.shots.every(s=>s.duration===10 && !s.treatment!.motion.includes('Dein Brief')));
  assert.ok(directionDocument(plan).includes(craneDraft.idea));
  assert.equal(Object.keys(filmStyleNames).length,FILM_STYLES.length);
  assert.throws(()=>planFilmDirection('Anime\nSzene 1 – 20 s: Ungeteilt',80),/Clip-Limit/);
  const single=planFilmDirection('Japanischer Anime. Sie springt über die Mauer.',80)!;
  assert.equal(single.shots.length,0);
  assert.equal(single.example?.beat,'action');
  assert.equal(single.total,8);
  const long=planFilmDirection('Anime in 16:9\n'+Array.from({length:120},(_,i)=>'Szene '+(i+1)+' – 10 s: Ort '+(i+1)).join('\n'),80)!;
  assert.equal(long.shots.at(-1)?.start,1190);
  assert.ok(directionDocument(long).includes('1190–1200 s'));
});

test('mixed treatments never decorate another style or an unresolved switch as Japanese anime',()=>{
  const raw={imagePrompt:'A harbour',videoPrompt:'Boat moves away'};
  const mixed=planFilmDirection('Anime und Realfilm\nSzene 1 – 7 s: Anime. Sie rennt.\nSzene 2 – 6 s: Realfilm. Der Zug fährt.\nSzene 3 – 7 s: Am Meer.',80)!;
  assert.deepEqual(mixed.shots.map(t=>t.style),['anime','live-action',undefined]);
  assert.deepEqual(mixed.shots.map(t=>!!t.treatment),[true,false,false]);
  for(const {id} of FILM_STYLES){
    if(id==='anime')continue;
    assert.equal(directAnimeShot(raw,id,'9:16',{}).scene,raw);
  }
  const both=applyFilmStyle(raw,detectFilmStyleIntent('Anime, später Realfilm'));
  assert.deepEqual(directAnimeShot(both,'anime','16:9',{}).scene,both);
});

test('a Japanese anime treatment survives camera, continuation, archive prompt and actual LTX argument assembly',()=>{
  const raw={imagePrompt:'Rain at the bridge',videoPrompt:'Hard cut: Nao leaps over the rail. Camera locked.',location:'Pier'};
  const styled=applyFilmStyle(raw,intent);
  const {scene,limited}=directAnimeShot({...styled,videoPrompt:applyDirectorCameraDirection(styled.videoPrompt,'Schwenk Links')},
    'anime','16:9',{cast:true,time:'Nacht'});
  assert.equal(limited,false);
  assert.deepEqual(directAnimeShot(scene,'anime','16:9',{cast:true,time:'Nacht'}).scene,scene);
  assert.deepEqual(sceneFilmStyles(scene),['anime']);
  assert.ok(scene.imagePrompt.includes(raw.imagePrompt));
  assert.match(scene.imagePrompt,/painted backgrounds/);
  const {prompt:base}=buildDirectorModelPrompt(scene,true,true);
  assert.match(base,/Continue the reference/);
  const {prompt}=prepareDirectorPerformancePrompt(base,false,{...scene,characterIds:['nao'],title:'Steg',narrationText:'',dialogueText:''});
  const provider=zeroGpuArguments('ltx23',prompt,{},null,17,10,undefined,'wide-v1');
  const sent=String(provider[1]);
  assert.ok(sent.includes(raw.videoPrompt));
  assert.match(sent,/Original Japanese 2D anime/);
  assert.match(sent,/key poses/);
  assert.match(sent,/night/);
  assert.doesNotMatch(sent,/pans smoothly/);
  assert.equal(sent.length<=2000,true);
  assert.deepEqual(provider.slice(-2),[512,768]);
});

test('direction is bounded, preserves stillness, and cannot fill an empty action',()=>{
  const empty=applyFilmStyle({imagePrompt:' ',videoPrompt:' ',location:''},intent);
  const result=directAnimeShot(empty,'anime','9:16',{});
  assert.deepEqual(result.scene,empty);
  assert.throws(()=>assertDirectorMotionPlan([result.scene]),/Bewegungsanweisung/);
  const long=applyFilmStyle({imagePrompt:'X'.repeat(1875),videoPrompt:'Y'.repeat(1600)},intent);
  const limited=directAnimeShot(long,'anime','9:16',{});
  assert.equal(limited.limited,true);
  assert.deepEqual(limited.scene,long);
  assert.equal(animeTreatment({action:'Regungslos auf der Bank.'},'9:16').beat,'still');
  assert.equal(animeTreatment({action:'Sie sagt „Er rennt“.',dialogue:true},'9:16').beat,'speech');
  assert.equal(animeTreatment({action:'Sie springt nicht. Sie bleibt regungslos.'},'16:9').beat,'still');
});

const sheetInput={idea:craneDraft.idea,durationSec:80,cast:[],roleDialogue:true,allowNewCast:true,makeId:()=> 'char-nao'};
test('one shot sheet survives the silent and spoken scene mix with exact visual references in the LTX inputs',()=>{
  const {draft,added}=compileDesignedShots(sheetInput)!;
  assert.equal(added.length,1);
  assert.equal(added[0].name,'Nao');
  assert.match(added[0].consistencyPrompt,/gelbem Regenmantel/);
  assert.equal(draft.title,'Der letzte Papierkranich');
  assert.deepEqual(draft.scenes.map(s=>(s.characterIds as string[]).length),[0,1,1,1,1,1,0,1]);
  assert.deepEqual(draft.scenes.map(s=>s.timeOfDay),[...Array(7).fill('Dämmerung'),'Nacht']);
  assert.deepEqual(draft.scenes.flatMap(s=>s.speechTurns??[]),[{speakerId:'char-nao',text:'Dein Brief hat es doch noch geschafft!'}]);
  const plan=planFilmDirection(craneDraft.idea,80)!;
  for(const [i,s] of draft.scenes.entries()){
    const target=plan.shots[i],hasNao=i!==0&&i!==6,hasBird=[0,1,3,6].includes(i);
    const styled=applyFilmStyle(s,intent);
    const {scene}=directAnimeShot({...styled,videoPrompt:applyDirectorCameraDirection(styled.videoPrompt,'Statisch')},
      'anime','16:9',{cast:hasNao,time:s.timeOfDay,dialogue:!!s.dialogueText});
    for(const text of [scene.imagePrompt,scene.videoPrompt]){
      assert.equal(text.includes('Regenmantel'),hasNao);
      assert.equal(text.includes('handgefalteter'),hasBird);
      assert.equal(text.includes('Dein Brief'),false);
      assert.ok(text.includes(target.action));
    }
    const model=buildDirectorModelPrompt(scene,true,false,hasNao?['Nao']:[],hasNao?[added[0].appearance]:[]);
    assert.equal(model.warning,undefined);
    const payload=zeroGpuArguments('ltx23',model.prompt,{},null,17,10,undefined,'wide-v1');
    const prompt=String(payload[1]);
    assert.ok(prompt.includes(target.treatment!.motion));
    assert.ok(prompt.includes(target.design!.designs));
    assert.equal(prompt.split('Original Japanese 2D anime.').length,2);
    assert.deepEqual(payload.slice(-2),[512,768]);
    const newArt=scene.imagePrompt.replace(target.action,'Ein zweiter, neuer Bildinhalt.');
    assert.match(buildDirectorModelPrompt({...scene,imagePrompt:newArt},false,false).prompt,/zweiter, neuer Bildinhalt/);
  }
});

test('shot-level changes update every named occurrence without adding an actor from quotes, substrings or a stale selection',()=>{
  const idea='Japanischer Anime\nFigur [Mai]: Grüne Mütze.\nFigur [Nao]: Orange Jacke.\nSzene 1: Nao sagt: „Mai wartet.“\nSzene 2: Nacht am Main.';
  const planned=compileDesignedShots({...sheetInput,idea,durationSec:20})!;
  assert.deepEqual(planned.added.map(p=>p.name),['Nao']);
  assert.deepEqual(planned.draft.scenes.map(s=>s.characterIds),[['char-nao'],[]]);
  assert.doesNotMatch(planned.draft.scenes[0].videoPrompt,/Mai|Grüne Mütze/);
  const updated=compileDesignedShots({...sheetInput,idea:idea.replace('Orange','Blaue'),durationSec:20,cast:planned.added,allowNewCast:false})!;
  assert.equal(updated.added.length,0);
  assert.match(updated.draft.scenes[0].imagePrompt,/Blaue Jacke/);
  assert.equal(planned.added[0].appearance,'Orange Jacke.');
  assert.throws(()=>compileDesignedShots({...sheetInput,roleDialogue:false}),/Dialog/);
  assert.throws(()=>compileDesignedShots({...sheetInput,allowNewCast:false}),/Besetzung/);
  for(const text of [idea.replace('[Mai]','[Nao]'),idea.replace('Nao sagt','Rei sagt'),idea.replace('Mai wartet.“','Mai.“ „Zwei.“'),idea+'\nSie singt.']){
    assert.throws(()=>compileDesignedShots({...sheetInput,idea:text,durationSec:20}));
  }
  assert.equal(compileDesignedShots({...sheetInput,idea:'Eine Filmidee ohne feste Figuren.'}),undefined);
});
