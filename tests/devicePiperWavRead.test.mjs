import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDevicePiperSession} from '../lib/devicePiper.ts';
import {DEVICE_PIPER_MODEL,DevicePiperPreparationError} from '../lib/devicePiperContract.ts';

const wavUrl='data:audio/wav;base64,YQ==';
function fixture(t) {
  const descriptors = ['Worker','FileReader'].map(key=>Object.getOwnPropertyDescriptor(globalThis,key));
  const requests=[],readers=[],workers=[];
  class WorkerFixture {
    constructor(){workers.push(this);}
    postMessage(request){requests.push(request);queueMicrotask(()=>this.onmessage?.({data:{wav:new ArrayBuffer(48)}}));}
    terminate(){this.terminated=true;}
  }
  class ReaderFixture {
    constructor(){readers.push(this);}
    readAsDataURL(blob){this.blob=blob;}
    abort(){this.aborted=true;this.onabort?.();}
    finish(result=wavUrl){this.result=result;this.onload?.();}
  }
  Object.defineProperty(globalThis,'Worker',{configurable:true,value:WorkerFixture});
  Object.defineProperty(globalThis,'FileReader',{configurable:true,value:ReaderFixture});
  t.after(()=>['Worker','FileReader'].forEach((key,i)=>descriptors[i]?Object.defineProperty(globalThis,key,descriptors[i]):Reflect.deleteProperty(globalThis,key)));
  return {requests,readers,workers};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const bounded=async promise=>{
  let timer;
  try {return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('WAV read did not settle')),250);})]);}
  finally{clearTimeout(timer);}
};

test('cancelled FileReader releases cache-only Piper session and permits explicit new recording',async t=>{
  const f=fixture(t),s=createDevicePiperSession(undefined,true),controller=new AbortController();
  t.after(()=>s.dispose());
  const job=s.synthesize('Hallo.',controller.signal);
  await tick();
  assert.equal(f.readers.length,1);
  const late=f.readers[0].onload;
  controller.abort(new DOMException('Abbruch','AbortError'));
  await assert.rejects(bounded(job),{name:'AbortError'});
  assert.equal(f.readers[0].aborted,true);
  assert.equal(f.readers[0].onload,null);
  assert.equal(f.workers[0].terminated,true);
  const next=s.synthesize('Weiter.');
  await tick();
  late?.(); // stale callback must not publish the cancelled recording
  f.readers[1].finish();
  assert.deepEqual(await bounded(next),{audioDataUrl:wavUrl,modelUsed:DEVICE_PIPER_MODEL});
  assert.deepEqual(f.requests.map(r=>r.cacheOnly),[true,true]);
  assert.equal(f.workers.length,2);
});

test('browser FileReader abort or malformed result rejects without preparation fallback',async t=>{
  const f=fixture(t),s=createDevicePiperSession(undefined,true);
  t.after(()=>s.dispose());
  const first=s.synthesize('Hallo.');
  await tick();f.readers[0].abort();
  await assert.rejects(bounded(first),error=>error.name==='AbortError' && !(error instanceof DevicePiperPreparationError));
  const second=s.synthesize('Weiter.');
  await tick();f.readers[1].finish(null);
  await assert.rejects(bounded(second),error=>/WAV-Aufnahme/.test(error.message)&&!(error instanceof DevicePiperPreparationError));
  assert.equal(f.requests.length,2);
  assert.ok(f.workers.every(w=>w.terminated));
});

test('successful recordings reuse the same worker and preserve WAV data URL',async t=>{
  const f=fixture(t),s=createDevicePiperSession(undefined,true);
  t.after(()=>s.dispose());
  for(const text of ['Erster Satz.','Zweiter Satz.']){
    const result=s.synthesize(text);
    await tick();f.readers.at(-1).finish();
    assert.deepEqual(await bounded(result),{audioDataUrl:wavUrl,modelUsed:DEVICE_PIPER_MODEL});
  }
  assert.equal(f.workers.length,1);
  assert.equal(f.requests.length,2);
  assert.ok(f.requests.every(r=>r.cacheOnly));
});

test('existing synthesis deadline also bounds WAV conversion',async t=>{
  const f=fixture(t),s=createDevicePiperSession(undefined,true),deadline=new AbortController();
  const descriptor=Object.getOwnPropertyDescriptor(AbortSignal,'timeout');
  Object.defineProperty(AbortSignal,'timeout',{configurable:true,value:()=>deadline.signal});
  t.after(()=>{Object.defineProperty(AbortSignal,'timeout',descriptor);s.dispose();});
  const result=s.synthesize('Hallo.');
  await tick();
  assert.equal(f.readers.length,1);
  deadline.abort(new DOMException('Zeitlimit','TimeoutError'));
  await assert.rejects(bounded(result),error=>/zu lange/.test(error.message)&&!(error instanceof DevicePiperPreparationError));
  assert.equal(f.readers[0].aborted,true);
  assert.equal(f.workers[0].terminated,true);
  assert.equal(f.requests.length,1);
});
