import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureContinuationFrame, precedingClipForContinuity } from '../lib/sceneClipContinuity.ts';
import { canPlanDirectorSpeechReference, composeCharacterReferenceSheet, prepareDirectorClipReference, wasUnreferencedEnsembleCut } from '../lib/directorClipReference.ts';
import { assertDirectorMotionPlan, buildDirectorModelPrompt } from '../lib/directorMotionPrompt.ts';
import { LTX_PROMPT_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
const url = '/api/projects/p/videos/a';
const a = { id: 'a', characterIds: ['elias'], location: 'Wohnung', timeOfDay: 'Nacht', videoUrl: url };
const b = { ...a, id: 'b', videoUrl: undefined };
test('adjacent compatible clip, including freshly archived clip before React updates', () => {
  assert.equal(precedingClipForContinuity([a,b], 'b', 'p', new Map()), url);
  assert.equal(precedingClipForContinuity([a,b], 'b', 'p', new Map([['a','/api/projects/p/videos/new']])), '/api/projects/p/videos/new');
  assert.equal(precedingClipForContinuity([a,b], 'a', 'p', new Map()), undefined);
});
test('a cut, cast change or missing cast must not inherit the previous frame', () => {
  for (const changed of [{ location:'Flur' }, {timeOfDay:'Tag'}, {characterIds:['mira']}, {characterIds:[]}]) {
    assert.equal(precedingClipForContinuity([a,{...b,...changed}], 'b', 'p', new Map()), undefined);
  }
  assert.equal(precedingClipForContinuity([a,{...b,id:'middle'},b], 'b', 'p', new Map()), undefined);
});
test('never load another project archive or an external video as a reference', () => {
  for (const videoUrl of ['https://other.invalid/video.mp4','/api/projects/other/videos/a',url+'/../b',url+'?x=1']) {
    assert.equal(precedingClipForContinuity([{...a,videoUrl},b], 'b', 'p', new Map()), undefined);
  }
  assert.equal(precedingClipForContinuity([{...a,videoUrl:'blob:owned'},b], 'b', 'p', new Map()), 'blob:owned');
});
function fixture(options: {error?: boolean; abort?: AbortController} = {}) {
  class Video extends EventTarget {
    muted=false; playsInline=false; preload=''; src=''; duration=3; videoWidth=1080; videoHeight=1920; readyState=2; seeking=false;
    time=0; paused=false; released=false;
    get currentTime(){return this.time;}
    set currentTime(t:number){this.time=t; this.dispatchEvent(new Event('seeked'));}
    load(){if(this.src){if(options.abort)options.abort.abort();else this.dispatchEvent(new Event(options.error?'error':'loadeddata'));}}
    pause(){this.paused=true;}
    removeAttribute(){this.src='';this.released=true;}
  }
  const video=new Video(); let dimensions:number[]=[];
  const canvas={width:0,height:0,getContext(){return {drawImage(v:unknown,x:number,y:number,w:number,h:number){assert.equal(v,video);assert.equal(x,0);assert.equal(y,0);dimensions=[w,h];}};},toBlob(cb:(b:Blob)=>void,type:string){cb(new Blob(['jpeg fixture'],{type}));}};
  return {video,canvas,dimensions:()=>dimensions,createVideo:()=>video as unknown as HTMLVideoElement,createCanvas:()=>canvas as unknown as HTMLCanvasElement};
}
test('seek near end, downscale, return JPEG and release video/canvas',async()=>{
  const f=fixture();const frame=await captureContinuationFrame(url,undefined,f.createVideo,f.createCanvas);
  assert.equal(frame.type,'image/jpeg');assert.equal(f.video.time,2.95);assert.deepEqual(f.dimensions(),[720,1280]);assert.ok(f.video.paused&&f.video.released);assert.equal(f.canvas.width,0);
});
test('decode error and abort release the borrowed source without drawing',async()=>{
  const f=fixture({error:true});await assert.rejects(captureContinuationFrame(url,undefined,f.createVideo,f.createCanvas),/dekodiert/);assert.ok(f.video.released);assert.deepEqual(f.dimensions(),[]);
  const c=new AbortController();const g=fixture({abort:c});await assert.rejects(captureContinuationFrame(url,c.signal,g.createVideo,g.createCanvas),{name:'AbortError'});assert.ok(g.video.released);assert.deepEqual(g.dimensions(),[]);
});

test('a take longer than the cut uses the final visible frame', async () => {
  const f = fixture();
  await captureContinuationFrame(url, undefined, f.createVideo, f.createCanvas, 1.5);
  assert.equal(f.video.time, 1.45);
});

test('Director continues the archived cut and can reuse a saved portrait on a new shot', async () => {
  const first = { ...a, durationSec: 1.5 };
  const second = { ...b, durationSec: 3 };
  const portraits = [{ id: 'elias', referenceImageUrl: 'data:image/png;base64,AAAA' }];
  const archive = new Map([[first.id, url]]);
  const referenceFrame = new Blob(['crop'], { type: 'image/jpeg' });
  const capture = async (source: string, duration: number) => {
    assert.equal(source, url);
    assert.equal(duration, 1.5);
    return referenceFrame;
  };
  const continued = await prepareDirectorClipReference([first, second], second, 'p', archive, portraits, undefined, capture);
  assert.deepEqual(continued, { image: referenceFrame, continuesShot: true });

  const cut = { ...second, location: 'Treppenhaus' };
  const newShot = await prepareDirectorClipReference([first, cut], cut, 'p', archive, portraits, undefined, async () => assert.fail('A cut must not inherit the previous frame'));
  assert.equal(newShot.image?.type, 'image/png');
  assert.equal(newShot.continuesShot, false);

  const explicit = { ...second, imageUrl: 'data:image/webp;base64,AAAA' };
  const recovery = await prepareDirectorClipReference([first, explicit], explicit, 'p', archive, portraits, undefined, async () => { throw new Error('decode'); });
  assert.equal(recovery.image?.type, 'image/webp');
  assert.match(recovery.warning ?? '', /vorhandene Bildreferenz/);

  const controller = new AbortController();
  await assert.rejects(prepareDirectorClipReference([first, second], second, 'p', archive, portraits, controller.signal, async () => {
    controller.abort();
    throw new Error('decode');
  }), { name: 'AbortError' });
});

test('bundled portrait is reusable for the first LTX shot; arbitrary URLs are not fetched', async () => {
  const shot = { ...a, durationSec: 10, videoUrl: undefined };
  const path = '/assets/images/char_elena_vance_1794745336698.jpg';
  const originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (input, init) => {
      calls++;
      assert.equal(String(input), path);
      assert.equal(init?.redirect, 'error');
      return new Response(new Blob(['portrait'], { type: 'image/jpeg' }));
    };
    const result = await prepareDirectorClipReference([shot], shot, 'p', new Map(), [{ id: 'elias', referenceImageUrl: path }]);
    assert.equal(result.image?.type, 'image/jpeg');
    for (const referenceImageUrl of ['https://other.invalid/image.jpg', '/api/private/image.jpg', '/assets/images/../private.jpg', path + '?query=1']) {
      const rejected = await prepareDirectorClipReference([shot], shot, 'p', new Map(), [{ id: 'elias', referenceImageUrl }]);
      assert.equal(rejected.image, undefined);
    }
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('Director does not use a previous final frame across an intentional film style switch', async () => {
  const first = { ...a, durationSec: 10, imagePrompt: 'Anime detective', videoPrompt: 'Anime character opens the door' };
  const switched = { ...b, durationSec: 10, imagePrompt: 'Photorealistic detective', videoPrompt: 'Photorealistic character opens the door' };
  const same = { ...switched, imagePrompt: 'Anime detective', videoPrompt: 'Anime character walks' };
  const archive = new Map([[first.id, url]]);
  const frame = new Blob(['frame'], { type: 'image/jpeg' });
  let captured = 0;
  const capture = async () => { captured += 1; return frame; };
  assert.deepEqual(await prepareDirectorClipReference([first, same], same, 'p', archive, [], undefined, capture), { image: frame, continuesShot: true });
  assert.deepEqual(await prepareDirectorClipReference([first, switched], switched, 'p', archive, [], undefined, capture), { continuesShot: false });
  assert.equal(captured, 1);
});

test('explicit new-shot commands preserve the saved portrait instead of continuing the previous composition', async () => {
  const { FILM_STYLES } = await import('../lib/filmStyleIntent.ts');
  const style = FILM_STYLES.find(s => s.id === 'anime')!.direction;
  const first = { ...a, durationSec: 5, videoPrompt: style + ' Detective turns.' };
  const archive = new Map([[first.id, url]]);
  const portraits = [{ id: 'elias', referenceImageUrl: 'data:image/png;base64,AAAA' }];
  for (const command of ['Harter Schnitt: Nahaufnahme.', 'Neue Einstellung: Totale.', 'Cut to a wide shot.', 'New shot: close-up.']) {
    const next = { ...b, durationSec: 5, videoPrompt: style + ' ' + command };
    assert.equal(precedingClipForContinuity([first, next], next.id, 'p', archive), undefined, command);
    const ref = await prepareDirectorClipReference([first, next], next, 'p', archive, portraits, undefined, async () => assert.fail('new shot must not borrow the previous frame'));
    assert.equal(ref.continuesShot, false);
    assert.equal(ref.image?.type, 'image/png');
  }
  const continuous = { ...b, videoPrompt: style + ' Detective cuts a piece of paper.' };
  assert.equal(precedingClipForContinuity([first, continuous], continuous.id, 'p', archive), url);
});

test('multi-character references follow scene cast order and are labeled in the model prompt', async () => {
  const scene = { ...a, id: 'ensemble', characterIds: ['elias', 'mara'], durationSec: 4, videoUrl: undefined, videoPrompt: 'Both characters exchange a glance.' };
  const fetched: string[] = [];
  let composed: Blob[] = [];
  const result = await prepareDirectorClipReference([scene], scene, 'p', new Map(), [
    { id: 'mara', name: 'Mara', appearance: 'Schwarze Locken', clothing: 'Grüner Mantel', referenceImageUrl: 'data:image/png;base64,AAAA' },
    { id: 'elias', name: 'Elias', appearance: 'Kurzes dunkles Haar', clothing: 'Dunkle Jacke', referenceImageUrl: 'data:image/png;base64,BBBB' },
  ], undefined, undefined, async input => {
    fetched.push(String(input));
    return new Response(new Blob([String(input)], { type: 'image/png' }));
  }, async images => {
    composed = [...images];
    return new Blob(['sheet'], { type: 'image/jpeg' });
  });
  assert.deepEqual(fetched, ['data:image/png;base64,BBBB', 'data:image/png;base64,AAAA']);
  assert.deepEqual(await Promise.all(composed.map(image => image.text())), fetched);
  assert.deepEqual(result.referenceCharacterNames, ['Elias', 'Mara']);
  assert.deepEqual(result.referenceCharacterTraits, ['Kurzes dunkles Haar; Dunkle Jacke', 'Schwarze Locken; Grüner Mantel']);
  assert.equal(result.image?.type, 'image/jpeg');
  assert.equal(result.continuesShot, false);

  const prompt = buildDirectorModelPrompt({ ...scene, imagePrompt: '' }, true, false, result.referenceCharacterNames, result.referenceCharacterTraits);
  assert.deepEqual(prompt, {
    prompt: 'Preserve character identity and clothing from the reference. Reference portraits are ordered left-to-right, top-to-bottom: Figur 1 (Elias), Figur 2 (Mara). Preserve these stored visual traits by portrait order: Figur 1: Kurzes dunkles Haar; Dunkle Jacke; Figur 2: Schwarze Locken; Grüner Mantel. Keep each identity and clothing distinct.. Both characters exchange a glance.. Wohnung',
  });

  const partial = await prepareDirectorClipReference([scene], scene, 'p', new Map(), [
    { id: 'elias', name: 'Elias', referenceImageUrl: 'data:image/png;base64,BBBB' },
  ], undefined, undefined, async () => new Response(new Blob(['portrait'], { type: 'image/png' })), async () => assert.fail('A single portrait is reused without a sheet'));
  assert.match(partial.warning ?? '', /Nicht für jede Figur/);
  assert.deepEqual(partial.referenceCharacterNames, ['Elias']);
});

test('Director keeps the full movement and only complete reference metadata when the ensemble exceeds the prompt budget', () => {
  const firstTrait = 'Kurzes dunkles Haar; Dunkle Jacke';
  const reference = 'Preserve character identity and clothing from the reference. Reference portraits are ordered left-to-right, top-to-bottom: Figur 1 (Elias), Figur 2 (Mara). Preserve these stored visual traits by portrait order: Figur 1: ' + firstTrait + '. Keep each identity and clothing distinct.';
  const videoPrompt = 'Aufstehen, umdrehen, zum Fenster gehen. '.repeat(60)
    .slice(0, LTX_PROMPT_MAX_CHARS - reference.length - 3) + '!';
  const scene = { videoPrompt, imagePrompt: 'Dämmerung', location: 'Wohnung' };
  assert.doesNotThrow(() => assertDirectorMotionPlan([scene]));
  const result = buildDirectorModelPrompt(scene, true, false, ['Elias', 'Mara'], [firstTrait, 'Schwarze Locken; Grüner Mantel']);
  assert.equal(result.prompt, reference + '. ' + videoPrompt);
  assert.equal(result.prompt.length, LTX_PROMPT_MAX_CHARS);
  assert.match(result.warning ?? '', /Figurenmerkmale.*Bild-\/Ortsbeschreibung/u);

  const baseReference = 'Preserve character identity and clothing from the reference.';
  const nearLimit = { ...scene, imagePrompt: '', location: '',
    videoPrompt: 'Bewegt sich langsam. '.repeat(110).slice(0, LTX_PROMPT_MAX_CHARS - baseReference.length - 3) + '!' };
  const minimal = buildDirectorModelPrompt(nearLimit, true, false, ['Elias', 'Mara'], [firstTrait, 'Grüner Mantel']);
  assert.equal(minimal.prompt, baseReference + '. ' + nearLimit.videoPrompt);
  assert.match(minimal.warning ?? '', /Beschriftungen der Bildreferenz/u);
  assert.throws(() => buildDirectorModelPrompt({ ...nearLimit, videoPrompt: nearLimit.videoPrompt + 'A' }, true, false), /Bewegungsanweisung überschreitet/u);
});

test('no portrait for an ensemble reports unconfirmed continuity without fetching ambiguous or unsupported portraits', async () => {
  const scene = { ...a, characterIds: ['elias', 'mara'], durationSec: 4, videoUrl: undefined };
  const result = await prepareDirectorClipReference([scene], scene, 'p', new Map(), [
    { id: 'elias', referenceImageUrl: 'data:image/png;base64,AAAA' },
    { id: 'elias', referenceImageUrl: 'data:image/png;base64,BBBB' },
    { id: 'mara', referenceImageUrl: 'https://other.invalid/image.jpg' },
  ], undefined, undefined, async () => assert.fail('No portrait has a supported unambiguous binding'));
  assert.equal(result.image, undefined);
  assert.equal(result.continuesShot, false);
  assert.match(result.warning ?? '', /Kontinuität.*unbestätigt/u);
});

test('legacy text-only ensemble eligibility excludes archived continuations and explicit images', () => {
  const prior = { ...a, characterIds: ['elias', 'mara'], durationSec: 4 };
  const scene = { ...b, characterIds: prior.characterIds, durationSec: 4 };
  const archive = new Map([[prior.id, url]]);
  assert.equal(wasUnreferencedEnsembleCut([prior, scene], scene, 'p', new Map()), true,
    'a scene video URL alone never authorized a continuation');
  assert.equal(wasUnreferencedEnsembleCut([prior, scene], scene, 'p', archive), false);
  const newShot = { ...scene, location: 'Treppenhaus' };
  assert.equal(wasUnreferencedEnsembleCut([prior, newShot], newShot, 'p', archive), true);
  const explicit = { ...newShot, imageUrl: 'data:image/png;base64,AAAA' };
  assert.equal(wasUnreferencedEnsembleCut([prior, explicit], explicit, 'p', archive), false);
  const solo = { ...newShot, characterIds: ['elias'] };
  assert.equal(wasUnreferencedEnsembleCut([prior, solo], solo, 'p', archive), false);
});

test('new solo speech planning requires a usable local reference or a compatible planned predecessor', () => {
  const scene = { ...b, durationSec: 4 };
  const preceding = { ...a, durationSec: 4, videoUrl: undefined };
  assert.equal(canPlanDirectorSpeechReference([scene], scene, []), false);
  assert.equal(canPlanDirectorSpeechReference([preceding, scene], scene, []), true);
  const cut = { ...scene, videoPrompt: 'Harter Schnitt: Nahaufnahme.' };
  assert.equal(canPlanDirectorSpeechReference([preceding, cut], cut, []), false);
  const portrait = { id: 'elias', referenceImageUrl: 'data:image/png;base64,AAAA' };
  assert.equal(canPlanDirectorSpeechReference([cut], cut, [portrait]), true);
  assert.equal(canPlanDirectorSpeechReference([cut], cut, [portrait, { ...portrait, referenceImageUrl: 'data:image/png;base64,BBBB' }]), false);
  const external = { ...cut, imageUrl: 'https://other.invalid/image.jpg' };
  assert.equal(canPlanDirectorSpeechReference([external], external, []), false);
  const explicit = { ...cut, imageUrl: '/assets/images/known.jpg' };
  assert.equal(canPlanDirectorSpeechReference([explicit], explicit, []), true);
  const ensemble = { ...explicit, characterIds: ['elias','mara'] };
  assert.equal(canPlanDirectorSpeechReference([ensemble], ensemble, []), false);
});

test('contact sheet bounds, centers and releases decoded portrait resources', async () => {
  const calls: Array<{ image: ImageBitmap; x: number; y: number; width: number; height: number }> = [];
  const closed: ImageBitmap[] = [];
  const canvas = {
    width: 0, height: 0,
    getContext() {
      return {
        fillStyle: '',
        fillRect() {},
        drawImage(image: ImageBitmap, x: number, y: number, width: number, height: number) {
          calls.push({ image, x, y, width, height });
        },
      };
    },
    toBlob(callback: (blob: Blob | null) => void, type: string) {
      callback(new Blob(['sheet'], { type }));
    },
  };
  const result = await composeCharacterReferenceSheet([new Blob(['one']), new Blob(['two']), new Blob(['three'])], undefined,
    async image => {
      const width = await image.text() === 'one' ? 100 : 200;
      const bitmap = { width, height: 200, close() { closed.push(bitmap as unknown as ImageBitmap); } } as ImageBitmap;
      return bitmap;
    },
    () => canvas as unknown as HTMLCanvasElement);
  assert.equal(result.type, 'image/jpeg');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(({ x, y }) => [x, y]), [[96, 0], [384, 0], [0, 384]]);
  assert.deepEqual([canvas.width, canvas.height], [0, 0], 'the temporary canvas is released after encoding');
  assert.equal(closed.length, 3);
  await assert.rejects(composeCharacterReferenceSheet([new Blob(['one'])]), /Ungültige Anzahl/);
});

test('continuation rejects ambiguous scene IDs and malformed cast identities', () => {
  assert.equal(precedingClipForContinuity([a, b, { ...b }], 'b', 'p', new Map()), undefined);
  assert.equal(precedingClipForContinuity([a, { ...a }, b], 'b', 'p', new Map()), undefined);
  assert.equal(precedingClipForContinuity([a, { ...b, characterIds: ['elias', ''] }], 'b', 'p', new Map()), undefined);
  assert.equal(precedingClipForContinuity([a, { ...b, characterIds: ['elias', '   '] }], 'b', 'p', new Map()), undefined);
  assert.equal(precedingClipForContinuity([a, { ...b, characterIds: ['elias', 'elias'] }], 'b', 'p', new Map()), url);
});

test('a changed reviewed frame must not fall back to another portrait and change the production signature', async () => {
  const {ProjectVideoIntegrityError}=await import('../lib/projectVideoDecodeSource.ts');
  const previous={...a,durationSec:8,imageUrl:'data:image/jpeg;base64,AAAA'};
  const next={...b,durationSec:8,imageUrl:'data:image/jpeg;base64,BBBB'};
  await assert.rejects(prepareDirectorClipReference([previous,next],next,'p',new Map([['a',url]]),[],undefined,
    async()=>{throw new ProjectVideoIntegrityError();},async()=>assert.fail('replacement reference must not be fetched')),{name:'ProjectVideoIntegrityError'});
});

test('required single-actor lip sync can plan an earlier same-cast cut, but optional routes stay unchanged', () => {
  const first = {...a, durationSec: 4, videoUrl: undefined};
  const middle = {...first,id:'middle',characterIds:['mara']};
  const cut = {...b,durationSec:4,location:'Bahnsteig',videoPrompt:'Harter Schnitt: Nahaufnahme.'};
  assert.equal(canPlanDirectorSpeechReference([first,middle,cut],cut,[]),false);
  assert.equal(canPlanDirectorSpeechReference([first,middle,cut],cut,[],true),true);
  assert.equal(canPlanDirectorSpeechReference([middle,cut],cut,[],true),false);
  assert.equal(canPlanDirectorSpeechReference([cut,first],cut,[],true),false);
  assert.equal(canPlanDirectorSpeechReference([first,{...first},cut],cut,[],true),false);
});

test('new required dialogue cut uses only an already reviewed same-cast same-style frame, never a camera continuation', async () => {
  const {prepareDirectorSpeechCutReference} = await import('../lib/directorClipReference.ts');
  const {ProjectVideoIntegrityError} = await import('../lib/projectVideoDecodeSource.ts');
  const first = {...a,durationSec:4,imagePrompt:'Anime detective',videoPrompt:'Anime detective walks.'};
  const middle = {...first,id:'middle',characterIds:['mara']};
  const cut = {...first,id:'cut',location:'Bahnsteig',videoPrompt:'Harter Schnitt: Anime detective close-up.'};
  const scenes=[first,middle,cut], none={continuesShot:false};
  const archive = new Map([[first.id,url],[middle.id,'/api/projects/p/videos/middle']]);
  const image = new Blob(['frame'],{type:'image/jpeg'});
  let captures=0;
  const capture=async (source:string,duration:number)=>{captures++;assert.equal(source,url);assert.equal(duration,4);return image;};
  const result = await prepareDirectorSpeechCutReference(none,scenes,cut,'p',archive,undefined,capture);
  assert.equal(result.image,image);assert.equal(result.continuesShot,false);assert.equal(result.reviewedCastCut,true);
  assert.match(result.warning ?? '',/Lippensynchronisation sind unbestätigt/u);
  const prompt = buildDirectorModelPrompt(cut,true,result.continuesShot);
  assert.match(prompt.prompt,/Preserve character identity/u);assert.doesNotMatch(prompt.prompt,/Continue the reference frame/u);
  const {routeDirectorClip} = await import('../lib/directorModelRouter.ts');
  const {describeDirectorSpeechShot} = await import('../src/zero/compiler/lipSyncPlan.ts');
  const {directorPerformanceContext,prepareDirectorClipIdentity} = await import('../src/zero/memory/clipPromptIdentity.ts');
  const speechScene = {...cut,title:'Dialog im Schnitt',cameraMovement:'Statisch' as const,narrationText:'',dialogueText:'Hallo.',speechTurns:[{speakerId:'elias',text:'Hallo.'}]};
  const routeInput = {scene:speechScene,durationSec:4,sendClipReferences:true,sendAudioReferences:true,useVoice:true,
    ...describeDirectorSpeechShot(speechScene,true),hasVoiceAudio:true,hasImage:Boolean(result.image)};
  assert.equal(routeDirectorClip(routeInput).model,'ltx25audio');
  assert.throws(()=>routeDirectorClip({...routeInput,hasImage:false}),/Bildreferenz/u);
  assert.equal(routeDirectorClip({...routeInput,sendAudioReferences:false}).model,'ltx23');
  const frame = {startSec:8,durationSec:4,frameCount:96,sceneId:cut.id};
  const origin={sceneId:first.id,archiveUrl:url,captureSec:4,bytes:{sha256:'a'.repeat(64),sizeBytes:1024,contentType:'video/mp4' as const}};
  const input={model:'ltx25audio',durationSec:4,seed:42,prompt:prompt.prompt,image,audio:new Blob(['wav fixture'],{type:'audio/wav'})};
  const identify=async (hash:string)=>prepareDirectorClipIdentity(input,input.prompt,new Set(),undefined,
    directorPerformanceContext(speechScene,frame,[],true,undefined,{...origin,bytes:{...origin.bytes,sha256:hash}}));
  const original=await identify(origin.bytes.sha256), changed=await identify('b'.repeat(64));
  assert.notEqual(original.signature,changed.signature);
  assert.equal(await changed.exactInput(original.signature),undefined,'a changed signed source archive cannot resume this cut');
  const explicit={image,continuesShot:false};
  assert.equal(await prepareDirectorSpeechCutReference(explicit,scenes,cut,'p',archive,undefined,capture),explicit);
  const foreign=new Map([[first.id,'/api/projects/other/videos/a']]);
  for(const unavailable of [new Map(),foreign])assert.equal(await prepareDirectorSpeechCutReference(none,scenes,cut,'p',unavailable,undefined,capture),none);
  const styleSwitch={...cut,imagePrompt:'Photorealistic detective',videoPrompt:'Harter Schnitt: Photorealistic detective close-up.'};
  assert.equal(await prepareDirectorSpeechCutReference(none,[first,styleSwitch],styleSwitch,'p',archive,undefined,capture),none);
  assert.equal(captures,1);
  await assert.rejects(prepareDirectorSpeechCutReference(none,scenes,cut,'p',archive,undefined,async()=>{throw new ProjectVideoIntegrityError();}),{name:'ProjectVideoIntegrityError'});
  await assert.rejects(prepareDirectorSpeechCutReference(none,scenes,cut,'p',archive,AbortSignal.abort(),capture),{name:'AbortError'});
});
