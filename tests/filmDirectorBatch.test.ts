import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateDirectorDraftInBatches, DIRECTOR_BATCH_MAX_TOKENS } from '../server/filmDirectorBatch.ts';

const draft = (start: number, count: number, duration: number) => ({
  title: `Film ${start}`, logline: 'Prämisse', concept: 'Filmstil', story: 'Ein Anfang und ein Ende.', screenplay: `Abschnitt ${start}`,
  productionStyles: ['anime'], scenes: Array.from({length: count}, (_, i) => ({ title: `Szene ${start+i}`, location: 'Bahnhof', timeOfDay: 'Nacht', durationSec: duration/count, narrationText: 'Eine Stimme.', imagePrompt: 'Night train', videoPrompt: 'Train moves' })),
});
test('80-second film is produced in two bounded ordered groups with continuity', async () => {
  const seen: number[] = [];
  const result = await generateDirectorDraftInBatches(8, 80, 10, async batch => {
    seen.push(batch.start);
    assert.equal(batch.count, 4); assert.equal(batch.durationSec, 40);
    assert.equal(batch.totalScenes, 8); assert.equal(batch.totalDurationSec, 80);
    assert.match(batch.context, batch.start === 1 ? /gesamten Film/ : /Szene 4/);
    if (batch.start === 5) assert.match(batch.context, /Film 1/);
    return draft(batch.start, batch.count, batch.durationSec);
  });
  assert.deepEqual(seen, [1,5]);
  assert.equal(result.title, 'Film 1'); assert.match(result.screenplay, /Szene 1\nTrain moves\nEine Stimme\.[\s\S]*Szene 8/);
  assert.doesNotMatch(result.screenplay, /Abschnitt/);
  assert.deepEqual(result.scenes.map(s => s.title), Array.from({length:8},(_,i)=>`Szene ${i+1}`));
  assert.equal(result.scenes.reduce((n,s)=>n+s.durationSec,0), 80);
  assert.equal(DIRECTOR_BATCH_MAX_TOKENS, 2048);
});
test('up to 120 scenes use bounded requests and exact aggregate batch targets', async () => {
  for (const [count, duration, max] of [[4,20,10],[9,83,10],[30,1200,1200],[120,1200,10]]) {
    let calls=0, seconds=0;
    const result = await generateDirectorDraftInBatches(count,duration,max,async batch=>{
      calls++; seconds+=batch.durationSec;
      assert.ok(batch.count<=4 && batch.durationSec>=batch.count*5 && batch.durationSec<=batch.count*max);
      assert.ok(batch.context.length<5500);
      return draft(batch.start,batch.count,batch.durationSec);
    });
    assert.equal(calls,Math.ceil(count/4)); assert.equal(seconds,duration); assert.equal(result.scenes.length,count);
  }
});
test('an incomplete batch or exhausted provider stops before any subsequent call', async () => {
  for(const failure of ['incomplete','quota','bad-metadata']) {
    const seen:number[]=[];
    await assert.rejects(generateDirectorDraftInBatches(12,120,10,async batch=>{
      seen.push(batch.start);
      if(batch.start===5) {
        if(failure==='quota') throw new Error('HTTP 429');
        if(failure==='bad-metadata') return {...draft(5,4,40),story:undefined} as never;
        return draft(5,3,40);
      }
      return draft(batch.start,batch.count,batch.durationSec);
    }), /Unvollständiger Modellabschnitt|HTTP 429/);
    assert.deepEqual(seen,[1,5]);
  }
});
test('invalid aggregate timeline stops before model execution', async () => {
  for(const [count,duration,max] of [[121,1200,10],[3,40,10],[8,20,10],[4,1201,1200]])
    await assert.rejects(generateDirectorDraftInBatches(count,duration,max,async()=>assert.fail('provider called')),RangeError);
});

test('complete scene groups survive an omitted redundant screenplay and keep spoken order', async () => {
  const result = await generateDirectorDraftInBatches(8,80,10,async batch=> {
    const value = draft(batch.start,batch.count,batch.durationSec);
    if(batch.start===1) delete (value as Partial<typeof value>).screenplay;
    return value;
  });
  assert.equal(result.scenes.length,8);
  assert.match(result.screenplay,/Szene 1[\s\S]*Szene 8/);
  const short = await generateDirectorDraftInBatches(4,20,10,async batch=>draft(batch.start,batch.count,batch.durationSec));
  assert.equal(short.screenplay,'Abschnitt 1');
});

test('director selects motion or storyboard guidance and production phase without extra model calls', async () => {
  for (const max of [10, 1200]) {
    const contexts: string[] = [];
    await generateDirectorDraftInBatches(9, 90, max, async batch => {
      contexts.push(batch.context);
      return draft(batch.start, batch.count, batch.durationSec);
    });
    assert.equal(contexts.length, 3);
    assert.match(contexts[0], /Regie:.*Einstieg/);
    assert.match(contexts[1], /Regie:.*Fortsetzung/);
    assert.match(contexts[2], /Regie:.*Abschluss/);
    for (const context of contexts) {
      assert.match(context, max === 10 ? /Animation:.*Ausgangs.*Zielzustand/ : /Storyboard:.*Komposition/);
      assert.match(context, /Schnitt & Ton:/);
      assert.match(context, /screenplay darf leer bleiben/);
    }
  }
  await generateDirectorDraftInBatches(4, 20, 10, async batch => {
    assert.match(batch.context, /Regie:.*Abschluss/);
    assert.doesNotMatch(batch.context, /screenplay darf leer bleiben/);
    return draft(batch.start, batch.count, batch.durationSec);
  });
});

test('handoff uses previous accepted shot and real spoken roles, not redundant legacy speech or asset references', async () => {
  const result = await generateDirectorDraftInBatches(8, 80, 10, async batch => {
    const value = draft(batch.start, batch.count, batch.durationSec);
    if (batch.start === 1) {
      Object.assign(value.scenes[3], {
        characterIds: ['elias'], cameraMovement: 'Schwenk Rechts', productionStyle: 'anime', imagePrompt: 'Black hoodie, blue platform light',
        speechTurns: [{speakerId:'narrator',text:'Die Uhr steht still.'}, {speakerId:'elias',text:'Wer ist da?',audioAssetId:'private_take',geminiVoice:'Charon'}],
        narrationText: 'LEGACY_DUPLICATE', dialogueText: 'LEGACY_DIALOGUE',
      });
    } else {
      const marker = 'Kontext: ';
      const handoff = JSON.parse(batch.context.slice(batch.context.indexOf(marker) + marker.length));
      assert.equal(handoff.previous.title, 'Szene 4');
      assert.deepEqual(handoff.previous.characterIds, ['elias']);
      assert.equal(handoff.previous.cameraMovement, 'Schwenk Rechts');
      assert.equal(handoff.previous.productionStyle, 'anime');
      assert.equal(handoff.previous.imagePrompt, 'Black hoodie, blue platform light');
      assert.deepEqual(handoff.previous.speechTurns, [{speakerId:'narrator',text:'Die Uhr steht still.'}, {speakerId:'elias',text:'Wer ist da?'}]);
      assert.doesNotMatch(batch.context, /LEGACY_DUPLICATE|LEGACY_DIALOGUE|private_take|Charon/);
    }
    return value;
  });
  assert.match(result.screenplay, /Die Uhr steht still\. Wer ist da\?/);
  assert.doesNotMatch(result.screenplay, /LEGACY_DUPLICATE|LEGACY_DIALOGUE/);
});

test('escaped model text cannot expand the continuity handoff beyond its context budget', async () => {
  const escaped = '\u0001\\"'.repeat(1000);
  await generateDirectorDraftInBatches(8, 80, 10, async batch => {
    if (batch.start === 5) {
      assert.ok(batch.context.length < 5500, String(batch.context.length));
      const handoff = JSON.parse(batch.context.slice(batch.context.indexOf('Kontext: ') + 'Kontext: '.length));
      assert.equal(typeof handoff.story, 'string');
      assert.ok(handoff.story.length > 0);
      assert.equal(handoff.previous.characterIds.length, 6);
      assert.equal(handoff.previous.speechTurns.length, 3);
    }
    const value = draft(batch.start, batch.count, batch.durationSec);
    if (batch.start === 1) {
      Object.assign(value, { title: escaped, logline: escaped, concept: escaped, story: escaped, productionStyles: Array.from({length:15},(_,i)=>'style'+i+'a'.repeat(30)) });
      Object.assign(value.scenes[3], {
        title: escaped, location: escaped, timeOfDay: escaped, imagePrompt: escaped,
        videoPrompt: 'Move ' + escaped.slice(0, 1000), cameraMovement: escaped,
        characterIds: Array.from({length:16},(_,i)=>String(i)+'x'.repeat(98)),
        speechTurns: Array.from({length:3},(_,i)=>({speakerId:String(i)+'s'.repeat(98),text:escaped.slice(0, 100)})),
      });
    }
    return value;
  });
});

test('local quality gate stops subsequent model groups for missing scene content', async () => {
  for (const patch of [{title:' '}, {imagePrompt:null}, {videoPrompt:' ... '}, {videoPrompt:'\n\t'}]) {
    const calls: number[] = [];
    await assert.rejects(generateDirectorDraftInBatches(12,120,10,async batch => {
      calls.push(batch.start);
      const value = draft(batch.start,batch.count,batch.durationSec);
      if(batch.start===5) Object.assign(value.scenes[0],patch);
      return value;
    }), /Unvollständiger Modellabschnitt/);
    assert.deepEqual(calls,[1,5]);
  }
  // Intentional static storyboard and text-to-video without a still reference remain possible.
  for (const max of [10,1200]) {
    const result = await generateDirectorDraftInBatches(4,20,max,async batch => {
      const value = draft(batch.start,batch.count,batch.durationSec);
      Object.assign(value.scenes[0],{imagePrompt:'',videoPrompt:max===10?'Subject turns':' '});
      return value;
    });
    assert.equal(result.scenes.length,4);
  }
});
