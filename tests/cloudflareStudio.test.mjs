import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import express from 'express';
import { cloudflareBranch, databaseTargetPolicy } from '../server/databaseTargetGuard.ts';
import { assertRestrictedDatabaseRuntime, usesCloudflareDatabase } from '../server/restrictedDatabaseRuntime.ts';
import { readReleaseFiles } from '../server/studioRoot.ts';
import { studioHttp } from '../deploy/cloudflare/node-http.mjs';
import { attachUpload } from '../deploy/cloudflare/uploads.mjs';
import { studioFetch } from '../lib/studioUpload.ts';

const site = 'https://studio.example';
const host = 'ep-fixture.c-2.eu-central-1.aws.neon.tech';
const login = 'zero_cfl_studio';
const branch = 'br-isolated-test';

test('Cloudflare accepts only the confirmed restricted Neon child and secure direct URI', async () => {
  const pw = randomBytes(12).toString('hex');
  const uri = 'postgresql://' + login + ':' + pw + '@' + host + '/neondb?sslmode=verify-full&channel_binding=require';
  const env = {
    NODE_ENV:'production', ZERO_DEPLOYMENT_ROLE:'production', ZERO_DB_RESTRICTED_RUNTIME:'true',
    ZERO_NEON_FUNCTION:'1', ZERO_NEON_BRANCH:branch, NEON_BRANCH_ID:branch, NEON_BRANCH:'zero-cloudflare-main',
    ZERO_DB_EXPECTED_NAME:'neondb', ZERO_DB_EXPECTED_SCHEMA:'public', ZERO_DB_EXPECTED_ROLE:login,
    ZERO_DB_EXPECTED_HOST:host, PGHOST:host, PGHOST_UNPOOLED:host, PGDATABASE:'neondb', PGUSER:login,
    PGPASSWORD:pw, DATABASE_URL:uri, DATABASE_URL_UNPOOLED:uri,
  };
  assert.equal(cloudflareBranch(env),branch);
  assert.equal(databaseTargetPolicy(env),'neondb');
  assert.equal(cloudflareBranch({}),undefined);
  for (const field of Object.keys(env)) {
    assert.throws(() => databaseTargetPolicy({...env, [field]:undefined}),/isolierte Neon|Verbindungsparameter/);
  }
  for (const change of [
    {NEON_BRANCH_ID:'br-different'}, {NEON_BRANCH:'production'}, {PGUSER:'neondb_owner'},
    {ZERO_DEPLOYMENT_ROLE:'preview'}, {RENDER:'true'}, {ZERO_HTTP_TEST_HANDLER:'1'},
    {ZERO_DB_EXPECTED_ROLE:'zero_main_app'}, {PGHOST:'ep-other.c-2.eu-central-1.aws.neon.tech'},
    {DATABASE_URL:uri.split('?')[0], DATABASE_URL_UNPOOLED:uri.split('?')[0]},
  ]) assert.throws(()=>databaseTargetPolicy({...env,...change}));
  const calls = [];
  const pool = {async query(sql, params) {
    calls.push({sql,params});
    return {rows:[{bound:false}]};
  }};
  await assert.rejects(assertRestrictedDatabaseRuntime(pool,login),/Rollenbindung/);
  await assert.rejects(assertRestrictedDatabaseRuntime(pool,login,branch),/Falscher Neon-Zweig/);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].params,[branch]);
  assert.match(calls[0].sql,/current_setting\('neon.branch_id'/);
  assert.equal(usesCloudflareDatabase(pool),false);
});

test('ZIP source retrieval permits only the reviewed, complete, digest-bound release', async () => {
  const raw = Buffer.from('test source');
  const packed = deflateRawSync(raw);
  const digest = createHash('sha256').update(packed).digest('hex');
  const entry = {digest,size:raw.length};
  const index = Object.fromEntries(['App.tsx','server.ts','package.json','index.html'].map(name=>[name,entry]));
  const pool = {async query(sql,params) {
    assert.match(sql,/^SELECT digest,packed FROM zero_owner_security.release_files/);
    assert.deepEqual(params,[[digest]]);
    return {rows:[{digest,packed},{digest:'unused',packed:Buffer.alloc(10)}]};
  }};
  const files = await readReleaseFiles(index,pool);
  assert.deepEqual(Object.keys(files),Object.keys(index));
  assert.deepEqual(files['App.tsx'],raw);
  for (const name of ['../test','lib/../test','media/file','data/project.json','/file','node_modules/pkg']) {
    await assert.rejects(readReleaseFiles({...index,[name]:entry},pool),/Ungültiger/);
  }
  await assert.rejects(readReleaseFiles({},pool),/Unvollständiger/);
  await assert.rejects(readReleaseFiles({...index,extra:{digest,size:raw.length+1}},pool),/Größe/);
  await assert.rejects(readReleaseFiles(index,{query:async()=>({rows:[]})}), /fehlt/);
  await assert.rejects(readReleaseFiles(index,{query:async()=>({rows:[{digest,packed:raw}]})}), /verändert/);
});

test('The private Node adapter preserves JSON, streaming, byte ranges, HEAD and empty responses', async () => {
  const app = express();
  app.set('trust proxy',1);
  app.use(express.json());
  app.post('/api/a',(q,r)=>r.json({host:q.hostname,proto:q.protocol,body:q.body,query:q.query,
    key:q.headers['x-zero-origin'],cookie:q.headers.cookie,user:q.headers.authorization}));
  app.get('/api/s',(_,r)=>{r.write('one');r.end('two');});
  const binary = randomBytes(1234567);
  app.get('/api/b',(q,r)=>{
    assert.equal(q.headers.range,'bytes=0-');
    r.status(206).set('content-range','bytes 0-1234566/1234567').cookie('test','local').send(binary);
  });
  app.get('/api/n',(_,r)=>r.status(204).end());
  const handle = studioHttp(app,site);
  const get = (url,options)=>handle(new Request('https://private.example/api/'+url,options));
  const result = await get('a?foo=bar',{method:'POST',headers:{'content-type':'application/json',
    'x-zero-origin':'unused',authorization:'unused',cookie:'unused','content-length':'7'},body:'{"v":4}'});
  assert.deepEqual(await result.json(),{host:'studio.example',proto:'https',body:{v:4},query:{foo:'bar'}});
  assert.equal(await (await get('s')).text(),'onetwo');
  assert.equal((await get('n')).status,204);
  assert.equal((await get('n',{method:'HEAD'})).body,null);
  for (const res of await Promise.all([get('b',{headers:{range:'bytes=0-'}}),get('b',{headers:{range:'bytes=0-'}})])) {
    assert.equal(res.headers.get('set-cookie'),null);
    assert.equal(res.headers.get('content-range'),'bytes 0-1234566/1234567');
    assert.equal(res.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),binary);
  }
});

const uploadPath = '/api/system/zip-import/preview';
const handshake = () => new Request(site+uploadPath,{headers:{origin:site,upgrade:'websocket'}});
const uploadHeaders = {'content-type':'application/zip','idempotency-key':'test-1'};
class TestSocket extends EventTarget {
  readyState = 1;
  received = [];
  send(msg) { this.received.push(msg); }
  deliver(data) { this.dispatchEvent(new MessageEvent('message',{data})); }
  close(code) { this.readyState=3; this.code=code; this.dispatchEvent(new Event('close')); }
}

test('Incomplete, excessive and mislabelled uploads never reach the app', () => {
  let calls = 0;
  for (const [size,method,bytes] of [[5,'POST',3],[4,'POST',6],[161*1024**2,'POST',0],[2,'DELETE',0]]) {
    const socket = new TestSocket();
    attachUpload(socket,handshake(),site,()=>{calls++;});
    socket.deliver(JSON.stringify({method,size,headers:uploadHeaders}));
    if (bytes) socket.deliver(new ArrayBuffer(bytes));
    socket.deliver('submit');
    assert.equal(socket.code,1008);
  }
  const socket = new TestSocket();
  attachUpload(socket,handshake(),site,()=>{calls++;});
  socket.deliver(JSON.stringify({method:'POST',size:2,headers:uploadHeaders}));
  socket.deliver(new ArrayBuffer(2));
  socket.close(1000);
  assert.equal(calls,0);
});

test('Real client and server upload a binary ZIP over 10 MiB once, small requests keep fetch', async t => {
  const original = {};
  const data = randomBytes(11*1024**2+123);
  let calls = 0;
  const uploads = [];
  const handler = async req => {
    uploads.push({bytes:Buffer.from(await req.arrayBuffer()),method:req.method,
      id:req.headers.get('idempotency-key'),origin:req.headers.get('origin')});
    return new Response('preview',{status:200,headers:{'content-length':'7'}});
  };
  class LocalSocket {
    readyState = 1;
    server = new TestSocket();
    constructor(url) {
      assert.equal(String(url),'wss://studio.example'+uploadPath);
      attachUpload(this.server,handshake(),site,handler);
      this.server.send = data=>queueMicrotask(()=>this.onmessage({data:typeof data==='string'?data:Uint8Array.from(data).buffer}));
      queueMicrotask(()=>this.onopen());
    }
    close() { this.readyState=3; this.server.close(1000); }
    async send(data) { this.server.deliver(data instanceof Blob?await data.arrayBuffer():data); }
  }
  const setGlobal = (name,value) => {
    original[name]=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
  };
  t.after(() => {
    for (const [name,descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis,name,descriptor);
      else delete globalThis[name];
    }
  });
  const fallback = async () => { calls++; return new Response('http'); };
  const init = {method:'POST',body:new Blob([data]),headers:uploadHeaders};
  assert.equal(await (await studioFetch(uploadPath,init,fallback)).text(),'http');
  setGlobal('document',{querySelector:()=>true});
  setGlobal('location',{origin:site});
  setGlobal('WebSocket',LocalSocket);
  assert.equal(await (await studioFetch(uploadPath,{...init,body:'small'},fallback)).text(),'http');
  await assert.rejects(studioFetch(uploadPath,{...init,signal:AbortSignal.abort()},fallback),{name:'AbortError'});
  const result = await studioFetch(uploadPath,init,fallback);
  assert.equal(await result.text(),'preview');
  assert.equal(calls,2);
  assert.equal(uploads.length,1);
  assert.equal(uploads[0].id,'test-1');
  assert.equal(uploads[0].origin,site);
  assert.equal(uploads[0].method,'POST');
  assert.ok(uploads[0].bytes.equals(data));
});
