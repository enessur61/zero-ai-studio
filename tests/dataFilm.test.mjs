import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DATA_FILM_EXAMPLE, parseDataFilmIdea, graphicCue, readGraphicCue, routeGeometry, routeAt } from '../lib/dataFilm.mjs';
import { drawDataFilmGraphic } from '../lib/dataFilmGraphics.mjs';
import { buildOfflineFilmDraft, resolveFilmDirectorDraft } from '../server/offlineFilmDraft.ts';
import { drawProceduralScene } from '../lib/proceduralMotion.ts';
import { resolveProductionSpecification } from '../lib/productionSpecification.ts';
import { applyFilmStyle, detectFilmStyleIntent } from '../lib/filmStyleIntent.ts';
import { createDataFilmTarget, isExactSilentDataFilm, isSpokenStoryboard, writeGraphicFrames } from '../src/zero/studio/dataFilmFrames.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from '../lib/videoFramePlan.ts';

test('only bounded, entirely local voiced storyboards can use frame-addressed audio', () => {
  const shot = { audioDataUrl:'data:audio/wav;base64,ABCD', durationSec:20, soundCue:'Wind' };
  const film = { scenes: Array(4).fill(shot), spokenStoryboard:true, requireMp4:true,
    includeSceneVoiceovers:true, requireSceneVoiceovers:true };
  assert.equal(isSpokenStoryboard(film), true);
  assert.equal(isExactSilentDataFilm(film), false);
  assert.equal(isSpokenStoryboard({ ...film, scenes:Array(6).fill(shot) }), true);
  for (const change of [
    { scenes:[] }, { scenes:Array(7).fill(shot) }, { spokenStoryboard:false }, { dataFilmSource:DATA_FILM_EXAMPLE },
    { includeSceneVoiceovers:false }, { requireSceneVoiceovers:false }, { requireMp4:false },
    { allowOwnServerCpuMp4:true }, { requireFullSceneClips:true }, { requireSceneStills:true },
    { expectedMusicSource:{} }, { audioUrl:'blob:score' }, { expectedSourceAudio:{} },
    { audioProvenanceProjectId:'original' }, { reviewedClipBytes:new Map() }, { reviewedClipProjectId:'cut' },
    { requiredMixedActorLipSync:true }, { requiredMixedActorSceneIds:new Set(['s1']) },
  ]) assert.equal(isSpokenStoryboard({...film,...change}),false,Object.keys(change)[0]);
  for (const change of [
    { imageUrl:'blob:still' }, { videoUrl:'blob:clip' }, { audioDataUrl:undefined },
    { audioDataUrl:'https://example.invalid/speech.wav' }, { durationSec:0 }, { durationSec:NaN },
  ]) assert.equal(isSpokenStoryboard({...film,scenes:[shot,{...shot,...change}]}),false,Object.keys(change)[0]);
});

test('one frame clock covers four spoken scenes without dropping a frame on slow writes', async () => {
  const plan = createVideoFramePlan([20,20,20,20], VIDEO_EXPORT_FPS);
  const keys = [];
  let samples = 0;
  let label = '';
  await writeGraphicFrames({ plan, label:'Storyboard mit Ton', signal:new AbortController().signal,
    paint(scene,frame) { assert.equal(scene * 480 + frame, samples / 2000); },
    progress(_percent, text) { label = text; } }, async (time, duration, key) => {
    if (key) keys.push(time);
    assert.equal(Math.round(time * 48_000),samples);
    if (samples % 48_000 === 0) await new Promise(resolve => setImmediate(resolve));
    samples += duration * 48_000;
  });
  assert.equal(samples,80 * 48_000);
  assert.deepEqual(keys,[0,20,40,60]);
  assert.equal(label,'Storyboard mit Ton · Bild 1920 von 1920');
});



test('only an exact authored silent graphic sequence may use the silent frame path', () => {
  const { scenes } = buildOfflineFilmDraft({ idea: DATA_FILM_EXAMPLE, genre: 'Dokumentarfilm', targetDurationSec: 20 });
  const film = { scenes, dataFilmSource: DATA_FILM_EXAMPLE, aspectRatio: '9:16', requireMp4: true, includeSceneVoiceovers: false };
  assert.equal(isExactSilentDataFilm(film), true);
  for (const change of [
    { scenes: [...scenes].reverse() }, { dataFilmSource: undefined }, { dataFilmSource: 'Ein Film' },
    { dataFilmSource: DATA_FILM_EXAMPLE.replace('Januar=12', 'Januar=13') },
    { dataFilmSource: DATA_FILM_EXAMPLE + '\nErzähler: Beispiel.' }, { aspectRatio: '16:9' },
    { includeSceneVoiceovers: true }, { includeSceneVoiceovers: undefined }, { requireSceneVoiceovers: true },
    { requireFullSceneClips: true }, { requireSceneStills: true }, { requireMp4: false }, { audioUrl: 'blob:music' },
    { audioProvenanceProjectId: 'original' }, { reviewedClipBytes: new Map() }, { requiredMixedActorLipSync: true },
  ]) assert.equal(isExactSilentDataFilm({ ...film, ...change }), false, Object.keys(change)[0]);
  for (const key of ['videoUrl','imageUrl','imagePrompt','soundCue','audioDataUrl','subtitleText','narrationText',
    'dialogueText','voiceover','speechTurns','characterIds','cameraMovement']) {
    assert.equal(isExactSilentDataFilm({ ...film, scenes: [{ ...scenes[0], [key]: 'changed' }, scenes[1]] }), false, key);
  }
});

test('data frames use a continuous 24 fps clock, including slow paints, with only one outstanding write', async () => {
  const plan = createVideoFramePlan([10, 10], VIDEO_EXPORT_FPS);
  let writing = false;
  const frames = [];
  const keys = [];
  const controller = new AbortController();
  await writeGraphicFrames({ plan, signal: controller.signal, paint(i, frame) {
    assert.equal(writing, false);
    frames.push([i, frame]);
  } }, async (time, duration, key) => {
    assert.equal(writing, false);
    writing = true;
    await new Promise(resolve => setImmediate(resolve));
    if (key) keys.push(time);
    assert.equal(time, (frames.length - 1) / 24);
    assert.equal(duration, 1 / 24);
    writing = false;
  });
  assert.equal(frames.length, 480);
  assert.deepEqual(frames[239], [0, 239]);
  assert.deepEqual(frames[240], [1, 0]);
  assert.deepEqual(frames.at(-1), [1, 239]);
  assert.deepEqual(keys, [0, 10]);
});

test('a stopped, incomplete or invalid data export cannot advance to more frames', async () => {
  const run = async (count, fail) => {
    const controller = new AbortController();
    let paints = 0;
    const work = writeGraphicFrames({ plan: [{ frameCount: count }], signal: controller.signal,
      paint: () => { paints++; } }, async () => {
      if (fail) throw Error('encoder stopped');
      controller.abort();
    });
    await assert.rejects(work, /aborted|encoder stopped|Bildplan/);
    return paints;
  };
  assert.equal(await run(480, false), 1);
  assert.equal(await run(480, true), 1);
  for (const count of [NaN, -1, 0, 2.5, 1200 * 24 + 1]) assert.equal(await run(count, false), 0);
});

test('classic MP4 permits a bounded index rewrite while streaming the media body in order', async () => {
  const tail = [];
  const store = createDataFilmTarget(async part => { tail.push(part); });
  const write = (position, data) => store.write({type: 'write', position, data: Uint8Array.from(data)});
  const split = 2 * 1024 * 1024;
  const file = () => store.complete(new Blob(tail));
  assert.throws(file, /Unvollständige/);
  await write(0, [1,2,0,0]);
  await write(2, [3,4]);
  assert.deepEqual([...new Uint8Array(await file().arrayBuffer())], [1,2,3,4]);
  await write(split - 1, [5,6,7]);
  await write(split + 2, [8,9]);
  await write(1, [42]);
  assert.equal(tail.length, 2);
  assert.equal(file().size, split + 4);
  assert.equal(file().type, 'video/mp4');
  assert.deepEqual([...new Uint8Array(await file().slice(0,4).arrayBuffer())], [1,42,3,4]);
  assert.deepEqual([...new Uint8Array(await file().slice(-5).arrayBuffer())], [5,6,7,8,9]);
  assert.throws(() => store.complete(new Blob()), /Unvollständige/);
  for (const pos of [split, split + 5, split - 1]) await assert.rejects(write(pos,[1,2]), /Lücke/);
  for (const pos of [-1, 0.3, NaN, 220*1024*1024]) await assert.rejects(write(pos,[1]), /Schreibbereich/);
});

function canvas() {
  const calls=[],stack=[];
  const ctx={globalAlpha:.65,fillStyle:'initial',strokeStyle:'initial',font:'initial',textAlign:'left',textBaseline:'top',
    save(){stack.push({globalAlpha:this.globalAlpha,fillStyle:this.fillStyle,strokeStyle:this.strokeStyle,font:this.font,textAlign:this.textAlign,textBaseline:this.textBaseline});},
    restore(){assert.ok(stack.length);Object.assign(this,stack.pop());},
  };
  for(const name of ['fillRect','moveTo','lineTo','arc','rect','fillText','beginPath','closePath','clip','fill','stroke']){
    ctx[name]=(...args)=>{for(const a of args)if(typeof a==='number')assert.ok(Number.isFinite(a));calls.push([name,...args]);};
  }
  return {ctx,calls,stack};
}
test('exact explicit offline production draft preserves input order, figures and narrator without generic story invention',async()=>{
  const idea=DATA_FILM_EXAMPLE+'\nErzähler: Diese drei Zahlen sind Beispieldaten.';
  const plan=parseDataFilmIdea(idea,21);
  assert.deepEqual(plan.shots.map(s=>s.durationSec),[11,10]);
  assert.equal(plan.shots[0].narration,'');
  assert.equal(plan.shots[1].narration,'Diese drei Zahlen sind Beispieldaten.');
  const input={idea,genre:'Dokumentarfilm',targetDurationSec:21};
  const draft=buildOfflineFilmDraft(input);
  assert.equal(draft.title,plan.title);
  assert.deepEqual(draft.scenes.map(s=>s.durationSec),[11,10]);
  assert.deepEqual(draft.scenes.map(s=>s.characterIds),[[],[]]);
  assert.deepEqual(draft.scenes.map(s=>s.narrationText),['','Diese drei Zahlen sind Beispieldaten.']);
  assert.ok(draft.scenes.every(s=>s.imagePrompt===''&&s.soundCue===''&&s.cameraMovement==='Statisch'));
  assert.deepEqual(draft.scenes.map(s=>readGraphicCue(s.videoPrompt)),plan.shots.map(s=>s.graphic));
  const style=detectFilmStyleIntent('Dokumentarfilm');
  for(const scene of draft.scenes)assert.deepEqual(readGraphicCue(applyFilmStyle(scene,style).videoPrompt),readGraphicCue(scene.videoPrompt));
  assert.throws(()=>buildOfflineFilmDraft({...input,fullClipMode:true}),/Storyboard/);
  let external=0;
  const provider=async()=>{external++;throw Error('No external request');};
  assert.deepEqual((await resolveFilmDirectorDraft(input,true,provider)).draft,draft);
  await assert.rejects(resolveFilmDirectorDraft(input,false,provider),/Storyboard/);
  await assert.rejects(resolveFilmDirectorDraft({...input,fullClipMode:true},true,provider),/Storyboard/);
  assert.equal(external,0);
});
test('structured values and spoken text cannot silently change export instructions',()=>{
  const idea=DATA_FILM_EXAMPLE.replace('Titel: Reise und Beispieldaten','Titel: Reise und Beispieldaten\nFormat: 16:9\nAuflösung: 1080p')+'\nErzähler: Eine Grafik zeigt 120 Sekunden; das ist kein Exportauftrag.';
  const spec=resolveProductionSpecification(idea,21);
  assert.equal(spec.durationSec,21);assert.equal(spec.aspectRatio,'16:9');assert.equal(spec.requestedResolution,'1080p');
  assert.equal(resolveProductionSpecification(DATA_FILM_EXAMPLE,20).aspectRatio,'9:16');
});
test('invalid input fails without silently inventing or truncating data',()=>{
  for(const bad of [
    'Kartenroute: A@91,0 | B@0,0','Kartenroute: A@0,0 | B@0,180',
    'Kartenroute: A@0,0 | B@0,0','Kartenroute: A@0,0 | A@1,1',
    'Balkendiagramm: A=NaN | B=1','Balkendiagramm: A=1e6 | B=2',
    'Balkendiagramm: A=2','Balkendiagramm: A=1 | a=2','Balkendiagramm: A=10000000000 | B=2',
    'Balkendiagramm: A=2 | B=3\nErzähler: Text\nErzähler: Zweiter Text',
    'Format: 1:1\nBalkendiagramm: A=1 | B=2','Auflösung: 2160p\nBalkendiagramm: A=1 | B=2',
    'Unbekannt: A=1 | B=2',
  ])assert.throws(()=>parseDataFilmIdea('ZERO DATENFILM\n'+bad,20));
  assert.equal(parseDataFilmIdea('Ein Film über Kartenroute und Balkendiagramm',20),undefined);
  assert.throws(()=>parseDataFilmIdea('ZERO DATENFILM\n'+Array(5).fill('Balkendiagramm: A=1 | B=2').join('\n'),20));
  assert.throws(()=>readGraphicCue('ZERO-GRAFIK: {"kind":"bars","items":[]}'));
  assert.throws(()=>readGraphicCue('ZERO-GRAFIK: broken'));
});
test('original great-circle interpolation supports short regional and dateline routes; elapsed path is monotone',()=>{
  for(const idea of ['Kartenroute: Stuttgart@48.78,9.18 | Berlin@52.52,13.405','Kartenroute: A@20,179 | B@21,-179 | C@22,-177']){
    const g=parseDataFilmIdea('ZERO DATENFILM\n'+idea,20).shots[0].graphic;
    const route=routeGeometry(g);
    assert.ok(route.maxLon-route.minLon<10);
    let prior=-1;
    for(let i=0;i<=100;i++){
      const point=routeAt(route,i/100);
      assert.ok(point.distance>=prior&&Number.isFinite(point.lon)&&Number.isFinite(point.lat));
      prior=point.distance;
    }
    assert.equal(routeAt(route,0).distance,0);
    assert.equal(routeAt(route,1).distance,route.distance);
    assert.ok(Math.abs(routeAt(route,1).lat-g.items.at(-1).lat)<1e-7);
  }
});
test('actual local renderer draws geographic land, route and signed chart with exact labels in both formats',()=>{
  const map=parseDataFilmIdea(DATA_FILM_EXAMPLE,20).shots[0].graphic;
  const chart=parseDataFilmIdea('ZERO DATENFILM\nBalkendiagramm: A=-12.5 | B=0 | C=18.25',20).shots[0].graphic;
  for(const [w,h] of [[1080,1920],[1920,1080]]){
    const c=canvas();const original=c.ctx.globalAlpha;
    assert.equal(drawDataFilmGraphic(c.ctx,w,h,.4,'Karte',graphicCue(map)),true);
    assert.equal(c.stack.length,0);assert.equal(c.ctx.globalAlpha,original);assert.equal(c.ctx.fillStyle,'initial');
    assert.ok(c.calls.filter(x=>x[0]==='lineTo').length>100);
    assert.ok(c.calls.some(x=>x[0]==='fillText'&&x[1]==='Stuttgart → Berlin'));
    assert.ok(c.calls.some(x=>x[0]==='fillText'&&x[1]==='Kartendaten: Natural Earth'));
    const a=canvas(),b=canvas(),context=graphicCue(chart);
    for(const [f,p] of [[a,0],[b,1]])drawDataFilmGraphic(f.ctx,w,h,p,'Daten',context);
    const barRects=c=>c.calls.filter(x=>x[0]==='fillRect').slice(1);
    assert.equal(barRects(a).length,3);assert.equal(barRects(b).length,3);
    assert.ok(barRects(a).every(x=>x[3]===0));
    assert.ok(barRects(b)[0][3]>0&&barRects(b)[1][3]===0&&barRects(b)[2][3]>0);
    assert.ok(b.calls.some(x=>x[0]==='fillText'&&x[1]==='-12,5'));
    assert.ok(b.calls.some(x=>x[0]==='fillText'&&x[1]==='18,25'));
    const local=canvas();
    drawProceduralScene({ctx:local.ctx,width:w,height:h,progress:1,title:'Daten',sceneIndex:0,actionContext:context});
    assert.deepEqual(local.calls,b.calls);assert.equal(local.stack.length,0);
  }
  const empty=canvas();assert.equal(drawDataFilmGraphic(empty.ctx,1080,1920,0,'Normal','Keine Grafik'),false);assert.equal(empty.calls.length,0);
});

test('data film headings and attribution keep their own lines in portrait and landscape', () => {
  const route = parseDataFilmIdea(DATA_FILM_EXAMPLE, 20).shots[0].graphic;
  for (const [width, height] of [[1080,1920],[1920,1080],[720,1280],[1280,720]]) {
    const {ctx} = canvas();
    const lines = [];
    ctx.fillText = (content, _x, y) => lines.push({content, y, font: Number(ctx.font.match(/(\d+)px/)[1])});
    drawDataFilmGraphic(ctx, width, height, 0.3, 'Stuttgart → Berlin', graphicCue(route));
    assert.equal(lines.length, 6);
    for (let i=1; i<lines.length; i++) {
      const current = lines[i], previous = lines[i-1];
      assert.ok(current.y - previous.y >= current.font + previous.font * .1,
        `${current.content} overlaps ${previous.content} at ${width} × ${height}`);
    }
  }
});
