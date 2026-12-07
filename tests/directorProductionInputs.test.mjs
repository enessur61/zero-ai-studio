import assert from 'node:assert/strict';
import {test} from 'node:test';
import {routeDirectorClip,directorLipSyncIntent} from '../lib/directorModelRouter.ts';
import {prepareDirectorClipReference} from '../lib/directorClipReference.ts';

const scene={id:'a',title:'Dialog',durationSec:8,characterIds:['elias'],location:'Flur',timeOfDay:'Nacht',videoPrompt:'Elias spricht.',imagePrompt:'Flur'};
const shot={scene,durationSec:8,sendClipReferences:true,sendAudioReferences:true,useVoice:true,singleActorDialogue:true,hasCharacterDialogue:true,hasImage:false,hasVoiceAudio:true};
const archived=new Map([['a','/api/projects/p/videos/a']]);
const imageA='data:image/png;base64,AAAA',imageB='data:image/png;base64,AAAB';
const prior={...scene,imageUrl:imageA},current={...scene,id:'b'};
const captureError=new Error('decoder unavailable');
const failCapture=async()=>{throw captureError};
test('optional absent image routes to existing free text-to-video adapter, required or unknown intent still blocks',()=>{
 const optional=directorLipSyncIntent('Eine warme deutsche Dialogstimme.');
 const required=directorLipSyncIntent('Die Lippen sollen zur Stimme passen.');
 assert.equal(optional,'optional');assert.equal(required,'required');
 const route=routeDirectorClip({...shot,allowSeparateTrackWithoutImage:optional!=='required'});
 assert.equal(route.model,'ltx23');assert.match(route.warning,/separater Dialogspur/);
 assert.throws(()=>routeDirectorClip({...shot,allowSeparateTrackWithoutImage:required!=='required'}),/Bildreferenz/);
 assert.throws(()=>routeDirectorClip(shot),/Bildreferenz/);
 assert.throws(()=>routeDirectorClip({...shot,allowSeparateTrackWithoutImage:true,hasVoiceAudio:false}),/Sprecheraufnahme/);
 assert.equal(routeDirectorClip({...shot,allowSeparateTrackWithoutImage:true,hasImage:true}).model,'ltx25audio');
 assert.equal(routeDirectorClip({...shot,sendAudioReferences:false,allowSeparateTrackWithoutImage:true}).model,'ltx23');
});
test('failed end-frame uses only the matching previous local image, not another GPU request',async()=>{
 const urls=[];
 const fetcher=async(url,init)=>{urls.push(url);assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');return {ok:true,blob:async()=>({type:'image/png',size:3})};};
 const result=await prepareDirectorClipReference([prior,current],current,'p',archived,[],undefined,failCapture,fetcher);
 assert.deepEqual(urls,[imageA]);assert.equal(result.image.type,'image/png');assert.equal(result.continuesShot,false);assert.match(result.warning,/Vorgängerszene/);
 const own={...current,imageUrl:imageB};
 await prepareDirectorClipReference([prior,own],own,'p',archived,[],undefined,failCapture,fetcher);
 assert.equal(urls.at(-1),imageB);
 await prepareDirectorClipReference([prior,current],current,'p',archived,[{id:'elias',referenceImageUrl:imageB}],undefined,failCapture,fetcher);
 assert.equal(urls.at(-1),imageB);
 const stable=await prepareDirectorClipReference([prior,current],current,'p',archived,[],undefined,async()=>({type:'image/jpeg',size:5}),fetcher);
 assert.equal(stable.continuesShot,true);assert.equal(urls.length,3);
});
test('different shot, cast, place, time, style or project cannot inherit an old reference',async()=>{
 const forbidden=async()=>assert.fail('unexpected capture/fetch');
 for(const changed of [{...current,characterIds:['elena']},{...current,location:'Straße'},{...current,timeOfDay:'Tag'},{...current,videoPrompt:'Neuer Shot. Anime.'},{...current,videoPrompt:'Harter Schnitt: Elias spricht.'}]){
   const result=await prepareDirectorClipReference([prior,changed],changed,'p',archived,[],undefined,forbidden,forbidden);
   assert.equal(result.image,undefined);assert.equal(result.continuesShot,false);
 }
 assert.equal((await prepareDirectorClipReference([prior,current],current,'other',archived,[],undefined,forbidden,forbidden)).image,undefined);
 await assert.rejects(prepareDirectorClipReference([{...prior,imageUrl:'https://remote.invalid/image.png'},current],current,'p',archived,[],undefined,failCapture,forbidden),error=>error===captureError);
 const controller=new AbortController();controller.abort();
 await assert.rejects(prepareDirectorClipReference([prior,current],current,'p',archived,[],controller.signal,forbidden,forbidden),{name:'AbortError'});
});
test('saved reference stays subject to size, format and read-failure gates',async()=>{
 for(const blob of [{type:'image/png',size:0},{type:'image/png',size:5*1024*1024+1},{type:'text/html',size:3}]){
  await assert.rejects(prepareDirectorClipReference([prior,current],current,'p',archived,[],undefined,failCapture,async()=>({ok:true,blob:async()=>blob})),/Format|5 MiB/);
 }
 await assert.rejects(prepareDirectorClipReference([prior,current],current,'p',archived,[],undefined,failCapture,async()=>({ok:false})),/nicht geladen/);
});
