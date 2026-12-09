import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareDeferredDirectorImages} from '../lib/deferredDirectorImages.ts';
import {ApiRequestError} from '../lib/api.ts';
import {cloudflareOperationKeys,runWithZeroPrincipal} from '../server/zeroPrincipalContext.ts';
const image='data:image/jpeg;base64,YQ==';
function fixture(){let p={id:'p',ownerId:'owner',version:1,scenes:[{id:'one',imagePrompt:'a'},{id:'two',imagePrompt:'b'}] as {id:string;imagePrompt:string;imageUrl?:string}[]};const calls:string[]=[];return {p,calls,io:{refresh:async()=>p,request:async(current:typeof p,id:string)=>{calls.push(id);p={...current,version:current.version+1,scenes:current.scenes.map(s=>s.id===id?{...s,imageUrl:image}:s)};return p;},accept:(next:typeof p)=>{p=next;},wait:async(ms:number)=>{assert.equal(ms,61000);}}};}
test('distinct Cloudflare calls under same parent have distinct stable keys and retain legacy fence',()=>{
  const run=()=>runWithZeroPrincipal('owner','request-key',()=>[cloudflareOperationKeys('glm','text','/text','a'),cloudflareOperationKeys('flux','image','/image','a'),cloudflareOperationKeys('flux','image','/image','b')]);
  const a=run(),b=run();assert.deepEqual(a,b);assert.equal(new Set(a.map(x=>x.idempotencyKey)).size,3);assert.equal(new Set(a.map(x=>x.legacyIdempotencyKey)).size,1);assert.ok(a.every(x=>x.idempotencyKey!==x.legacyIdempotencyKey));
});
test('image two waits after typed local rejection, with image one already persisted',async()=>{
  const f=fixture(),request=f.io.request;let blocked=false;
  f.io.request=async(current,id)=>{if(id==='two'&&!blocked){blocked=true;assert.ok(current.scenes[0].imageUrl);throw new ApiRequestError('rate',429,{code:'ZERO_RESOURCE_RATE_LIMITED',providerStarted:false,retryAfterSeconds:61});}return request(current,id);};
  const out=await prepareDeferredDirectorImages(f.p,f.io);assert.deepEqual(f.calls,['one','two']);assert.equal(out.version,3);assert.ok(out.scenes.every(s=>s.imageUrl));
  assert.equal(await prepareDeferredDirectorImages(out,f.io),out);assert.deepEqual(f.calls,['one','two']);
});
test('unknown image outcome stops before later scene; no automatic replay',async()=>{
  const f=fixture();let calls=0;f.io.request=async()=>{calls++;throw Error('lost response');};
  await assert.rejects(prepareDeferredDirectorImages(f.p,f.io),/lost response/);assert.equal(calls,1);
});
test('version or prompt change during wait blocks retry',async()=>{
  const f=fixture();let calls=0;f.io.request=async()=>{calls++;throw new ApiRequestError('rate',429,{code:'ZERO_RESOURCE_RATE_LIMITED',providerStarted:false,retryAfterSeconds:61});};
  f.io.refresh=async()=>({...f.p,version:2});await assert.rejects(prepareDeferredDirectorImages(f.p,f.io),/Projektversion/);assert.equal(calls,1);
});
