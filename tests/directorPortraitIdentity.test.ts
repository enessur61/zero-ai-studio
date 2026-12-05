import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareDirectorClipReference } from '../lib/directorClipReference.ts';
const shot = {id:'a',durationSec:5,characterIds:['elias'],location:'Flur',timeOfDay:'Nacht'};
const portrait = 'data:image/png;base64,AAAA';
const different = 'data:image/webp;base64,AAAA';
test('conflicting portrait identities never pick an arbitrary character reference', async () => {
  for (const references of [[portrait,different],[different,portrait],[portrait,'https://other.invalid/image.jpg']]) {
    const profiles=references.map(referenceImageUrl=>({id:'elias',referenceImageUrl}));
    const result=await prepareDirectorClipReference([shot],shot,'p',new Map(),profiles);
    assert.equal(result.image,undefined);
    assert.equal(result.continuesShot,false);
  }
});
test('identical portraits, metadata-poor aliases and explicit scene image preserve valid reference', async () => {
  const result=await prepareDirectorClipReference([shot],shot,'p',new Map(),[{id:'elias',referenceImageUrl:portrait},{id:'elias',referenceImageUrl:portrait}]);
  assert.equal(result.image?.type,'image/png');
  const missing=await prepareDirectorClipReference([shot],shot,'p',new Map(),[{id:'elias',referenceImageUrl:''},{id:'elias',referenceImageUrl:portrait}]);
  assert.equal(missing.image?.type,'image/png');
  const explicit={...shot,imageUrl:different};
  const chosen=await prepareDirectorClipReference([explicit],explicit,'p',new Map(),[{id:'elias',referenceImageUrl:portrait},{id:'elias',referenceImageUrl:different}]);
  assert.equal(chosen.image?.type,'image/webp');
});
test('validated previous cut remains authoritative over ambiguous portrait records', async () => {
  const next={...shot,id:'b'};
  const frame=new Blob(['fixture'],{type:'image/jpeg'});
  const result=await prepareDirectorClipReference([shot,next],next,'p',new Map([['a','/api/projects/p/videos/a']]),[{id:'elias',referenceImageUrl:portrait},{id:'elias',referenceImageUrl:different}],undefined,async (url,duration)=>{
    assert.equal(url,'/api/projects/p/videos/a');assert.equal(duration,5);return frame;
  });
  assert.deepEqual(result,{image:frame,continuesShot:true});
});
