import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createDirectorDraftHandler, studioDraftStore } from '../server/directorDrafts.ts';
import { PersistentStateConflictError } from '../server/persistenceErrors.ts';
import { ZERO_ADMIN_PRINCIPAL } from '../server/projectIdentity.ts';
import { isDirectorDraftBook } from '../src/zero/memory/directorDrafts.ts';
import type { ZeroDatabase } from '../server/store.ts';

const draft={idea:'Ein Leuchtturm am Horizont 🌊', genre:'Drama', durationSec:80, characterId:'', seriesId:'',narration:'none'};
const save={action:'save',revision:0,draft};
const bob={id:'user:59c9f11e-6b61-4d70-9d69-b92c21bbaff4',role:'user'};

test('same-origin owner API scopes drafts, avoids duplicate writes and never mutates prior project data', async t=>{
  let db = {projects:[{id:'p0'}],characters:[],continuity:{},untouched:1} as unknown as ZeroDatabase;
  const before = structuredClone(db);
  let revision=90, reads=0, fail=false, race=false;
  const revisions=new WeakMap();
  const store=studioDraftStore({
    load:async()=>{
      reads++;
      if (fail) throw new Error('confidential');
      const snapshot=structuredClone(db);
      revisions.set(snapshot,revision);
      return snapshot;
    },
    revision:state=>revisions.get(state),
    save:async (state,opts)=>{
      if(race || opts?.expectedRevision!==revision) throw new PersistentStateConflictError(90,91);
      db=state;
      revision++;
    },
  });
  const app=express();
  app.use(express.json());
  app.use((req,res,next)=>{
    res.locals.zeroProjectPrincipal=req.get('test-owner')==='a'?ZERO_ADMIN_PRINCIPAL:
      req.get('test-owner')==='b'?bob:null;
    next();
  });
  app.all('/api/film/drafts',createDirectorDraftHandler(store));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  async function send(user:string,body?:unknown,requestOrigin=origin,location='studio') {
    const response=await fetch(origin+'/api/film/drafts',{
      method:body===undefined?'GET':'PUT',
      headers:{'test-owner':user,origin:requestOrigin,'Content-Type':'application/json','X-Zero-Drafts':location},
      body:body===undefined?undefined:JSON.stringify(body),
    });
    assert.match(response.headers.get('cache-control')||'',/no-store/);
    const payload=await response.json();
    if(response.ok)assert.ok(isDirectorDraftBook(payload.book));
    return {status:response.status,...payload};
  }
  assert.equal((await send('none')).status,401);
  assert.equal((await send('a',save,'https://other.invalid')).status,403);
  assert.equal((await send('a',save,origin,'neon')).status,409);
  assert.equal((await send('a',{...save,ownerId:bob.id})).status,400);
  assert.equal((await send('a',{...save,draft:{...draft,sendAudioReferences:true}})).status,400);
  assert.equal(reads,0);
  assert.deepEqual((await send('a')).book,{revision:0,entries:[]});
  assert.equal(revision,90);
  assert.deepEqual(db,before);
  const a=await send('a',save);
  assert.equal(a.status,200);
  assert.equal(a.location,'studio');
  assert.deepEqual(a.book.entries[0].draft,draft);
  assert.equal(revision,91);
  assert.deepEqual((await send('a',save)).book,a.book);
  assert.equal(revision,91);
  assert.equal((await send('a',{...save,draft:{...draft,genre:'Noir'}})).status,409);
  assert.equal((await send('b')).book.entries.length,0);
  assert.equal((await send('b',{action:'remove',id:1,revision:0})).status,409);
  const b=await send('b',{...save,draft:{...draft,idea:'Zweiter Film'}});
  assert.equal(b.status,200);
  assert.equal(revision,92);
  assert.deepEqual((await send('a')).book,a.book);
  race=true;
  const remove={action:'remove',id:1,revision:1};
  assert.equal((await send('a',remove)).status,409);
  assert.deepEqual((await send('a')).book,a.book);
  race=false;
  assert.equal((await send('a',remove)).book.entries.length,0);
  assert.deepEqual((await send('b')).book,b.book);
  assert.equal(revision,93);
  const {directorDrafts,...original}=db;
  assert.deepEqual(original,before);
  fail=true;
  const error=await send('a',save);
  assert.equal(error.status,503);
  assert.doesNotMatch(JSON.stringify(error),/confidential/);
  fail=false;
  directorDrafts![ZERO_ADMIN_PRINCIPAL.id].revision=-1;
  assert.equal((await send('a',save)).status,503);
  assert.equal(revision,93);
});

test('two actual writes from the same base cannot both commit', async ()=>{
  let revision=30;
  const db = {projects:[]} as unknown as ZeroDatabase;
  const store=studioDraftStore({
    load:async()=>db,
    revision:()=>revision,
    save:async(_db,opts)=>{
      if(opts?.expectedRevision!==revision)throw new PersistentStateConflictError(30,revision);
      revision++;
    },
  });
  const read1=await store.read('admin:primary');
  const read2=await store.read('admin:primary');
  const first={revision:1,entries:[]};
  const results=await Promise.all([read1.commit(first),read2.commit(first)]);
  assert.deepEqual(results,[true,false]);
  assert.equal(revision,31);
});

// Included only by the explicitly isolated, native PostgreSQL test job.
if (process.env.ZERO_POSTGRES_TESTS === 'true') test('real PostgreSQL app storage recovers after reconnect and protects competing edits', async t=>{
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname) &&
    url.pathname === '/zero_test' && !url.search);
  const {Pool} = await import('pg');
  const {getDbRevision,loadDb,saveDb} = await import('../server/store.ts');
  const {getPostgresPool, createPostgresStateStore} = await import('../server/persistence.ts');
  const fresh = new Pool({connectionString:url.href});
  const base = getPostgresPool();
  t.after(async()=>{ await Promise.all([base.end(),fresh.end()]); });
  assert.equal((await base.query("SELECT to_regclass('public.zero_app_state') IS NULL AS unused")).rows[0].unused,true);
  const repo = studioDraftStore({load:loadDb,revision:getDbRevision,save:saveDb});
  const admin = ZERO_ADMIN_PRINCIPAL.id;
  const before = await loadDb();
  const snapshots = await Promise.all([repo.read(admin), repo.read(admin)]);
  const entry={id:1,savedAt:new Date().toISOString(), draft};
  const competing={...entry,draft:{...draft,genre:'Noir'}};
  const writes = await Promise.all([
    snapshots[0].commit({revision:1,entries:[entry]}),
    snapshots[1].commit({revision:1,entries:[competing]}),
  ]);
  assert.equal(writes.filter(Boolean).length,1);
  const after = await createPostgresStateStore(fresh).read<ZeroDatabase>();
  assert.equal(after?.revision,getDbRevision(before)+1);
  assert.deepEqual(after?.payload.directorDrafts?.[admin].entries,[writes[0]?entry:competing]);
  assert.deepEqual(after?.payload.projects,JSON.parse(JSON.stringify(before.projects)));
  assert.deepEqual(after?.payload.characters,JSON.parse(JSON.stringify(before.characters)));
  const own = await repo.read(admin);
  const other = await repo.read(bob.id);
  assert.deepEqual(own.book,after?.payload.directorDrafts?.[admin]);
  assert.deepEqual(other.book,{revision:0,entries:[]});
});
