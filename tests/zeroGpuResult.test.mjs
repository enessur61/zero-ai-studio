import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZeroGpuResult } from '../lib/zeroGpuResult.ts';
import { ZeroGpuProductionPausedError } from '../lib/zeroGpuDiagnostics.ts';

const encoder = new TextEncoder();
const signal = () => new AbortController().signal;
const complete = 'event: complete\ndata: [42]\n\n';
const response = chunks => new Response(new ReadableStream({
  start(c) { for (const chunk of chunks) c.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk); c.close(); },
}));
const unknown = error => error instanceof ZeroGpuProductionPausedError && error.reason === 'unknown' && !error.submissionRejected;

test('original parser receives real streamed UTF-8, BOM, multiline JSON and all line endings', async () => {
  for (const nl of ['\n', '\r', '\r\n']) {
    const text = '\uFEFF' + [': comment', 'id: transient', 'retry: 1', '', 'event: heartbeat', 'data: null', '',
      'event: complete', 'data: [', 'data: "Grüße 💬",', 'data: 42]', '', ''].join(nl);
    const bytes = encoder.encode(text);
    for (const step of [1,2,3,7,128,bytes.length]) {
      const chunks = [];
      for (let i=0;i<bytes.length;i+=step) chunks.push(bytes.slice(i,i+step));
      assert.deepEqual(await readZeroGpuResult(response(chunks),signal()),['Grüße 💬',42]);
    }
  }
});
test('first complete event wins without parsing later garbage or retry directives', async () => {
  assert.deepEqual(await readZeroGpuResult(response([complete+'event: error\ndata: "GPU quota exceeded"\n\n']),signal()),[42]);
  assert.equal(await readZeroGpuResult(response(['event: complete\ndata: null\n\n']),signal()),null);
});
test('only explicit terminal quota and busy classifications may release a reservation', async () => {
  for (const [payload,reason] of [['"ZeroGPU quota exhausted"','quota'],['{"message":"queue is full"}','busy']]) {
    await assert.rejects(readZeroGpuResult(response(['event: error\ndata: '+payload+'\n\n'+complete]),signal()),
      e=>e instanceof ZeroGpuProductionPausedError && e.reason===reason && !e.submissionRejected);
  }
  await assert.rejects(readZeroGpuResult(response(['event: error\ndata: null\n\n'+complete]),signal()),unknown);
});
test('data-less and duplicate terminal headers fail closed even before a later success', async () => {
  for (const prefix of ['event: error\n\n','event: complete\n\n','event: heartbeat\nevent: error\ndata: "GPU quota exceeded"\n\n',
    'event: error\nevent: complete\ndata: [42]\n\n','event: complete\ndata: not-json\n\n']) {
    await assert.rejects(readZeroGpuResult(response([prefix,complete]),signal()),unknown);
  }
});
test('EOF never fabricates a terminal event; malformed UTF-8 retains the reservation', async () => {
  for(const text of ['event: complete\ndata: [42]','event: complete\ndata: [42]\n','event: heartbeat\n\n','']) {
    await assert.rejects(readZeroGpuResult(response([text]),signal()),unknown);
  }
  await assert.rejects(readZeroGpuResult(response([encoder.encode('event: complete\ndata: ["'),new Uint8Array([0xc3,0x28]),encoder.encode('"]\n\n')]),signal()),unknown);
});
test('raw block cap covers single-line payloads, comments, unknown fields and fragmented data', async () => {
  for (const head of ['data: ',': ','event: ','ignored: ']) {
    await assert.rejects(readZeroGpuResult(response([head+'x'.repeat(256001)+'\n\n',complete]),signal()),/zu groß/);
    await assert.rejects(readZeroGpuResult(response([head,'x'.repeat(128001),'x'.repeat(128001),complete]),signal()),/zu groß/);
  }
});
test('large batches of heartbeats remain bounded, and aggregate stream limit is enforced', async () => {
  const heartbeat='event: heartbeat\ndata: null\n\n';
  assert.deepEqual(await readZeroGpuResult(response([heartbeat.repeat(10000),complete]),signal()),[42]);
  await assert.rejects(readZeroGpuResult(response([heartbeat.repeat(Math.ceil(8*1024*1024/heartbeat.length))+'x',complete]),signal()),/zu groß/);
});
test('embedded Unicode line separators are data, not separate event headers', async () => {
  const value='text\u2028event: error\u2029text';
  assert.deepEqual(await readZeroGpuResult(response(['event: complete\ndata: '+JSON.stringify([value])+'\n\n']),signal()),[value]);
});
test('abort during suspended provider stream settles promptly and cancels exactly once', async () => {
  const controller = new AbortController();let started, cancelled=0;
  const pulling=new Promise(resolve=>started=resolve);
  const stream=new ReadableStream({pull(){started();return new Promise(()=>{});},cancel(){cancelled++;}},{highWaterMark:0});
  const pending=readZeroGpuResult(new Response(stream),controller.signal);
  await pulling;controller.abort(new DOMException('cancelled','AbortError'));
  let timer;
  try {await assert.rejects(Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('stalled')),300);})]),{name:'AbortError'});}
  finally{clearTimeout(timer);}
  assert.equal(cancelled,1);
});
test('already aborted or absent response body never creates completion', async () => {
  await assert.rejects(readZeroGpuResult(new Response(complete),AbortSignal.abort()),{name:'AbortError'});
  await assert.rejects(readZeroGpuResult(new Response(null),signal()),/Ergebnisstream fehlt/);
});
