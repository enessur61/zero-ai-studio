import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewDirectorDrafts } from '../server/previewDirectorDrafts.ts';
import { changeDirectorDrafts, emptyDirectorDrafts, type DirectorDraftInput } from '../src/zero/memory/directorDrafts.ts';

const actor='admin:primary';
const target={project:'test-dev',branch:'br-dev',endpoint:'ep-dev'};
const input:DirectorDraftInput={idea:"Ein Schiff namens 'Morgen'. 🌊",genre:'Abenteuer',durationSec:80,
  characterId:'',seriesId:'',narration:'local-cast'};
const changed=changeDirectorDrafts(emptyDirectorDrafts(),{action:'save',revision:0,draft:input},new Date().toISOString()).book;
const first={revision:'0',entries:'[]'};

test('a Neon draft write includes the original revision, exact destination and parameterized entries',async()=>{
  const statements:string[]=[];
  const port=previewDirectorDrafts(target,async(sql,args)=>{
    assert.deepEqual(args.slice(0,3),Object.values(target));
    assert.ok(!sql.includes(input.idea));
    statements.push(sql);
    if(sql.startsWith('SELECT'))return [first];
    assert.equal(args[3],'0');
    assert.deepEqual(JSON.parse(args[4]),changed.entries);
    return [{revision:'1',entries:args[4]}];
  });
  assert.equal(port.location,'neon');
  await assert.rejects(port.read('user:other'));
  assert.equal(statements.length,0);
  const loaded=await port.read(actor);
  assert.deepEqual(loaded.book,emptyDirectorDrafts());
  await assert.rejects(loaded.commit({...changed,revision:9}));
  assert.equal(await loaded.commit(changed),true);
  assert.equal(statements.length,2);
  assert.match(statements[1],/revision=\$4::bigint/);
});

test('missing or inconsistent replies never permit a local fallback or success', async()=>{
  assert.throws(()=>previewDirectorDrafts({...target,branch:''},async()=>[]));
  for (const rows of [[],[first,first],[{...first,revision:'1.2'}],[{...first,entries:'{}'}]]) {
    await assert.rejects(previewDirectorDrafts(target,async()=>rows).read(actor));
  }
  for(const rows of [[],[first],[{revision:'1',entries:'[]'}],[first,first]]) {
    const shelf=await previewDirectorDrafts(target,async sql=>sql.startsWith('SELECT')?[first]:rows).read(actor);
    if(!rows.length)assert.equal(await shelf.commit(changed),false);
    else await assert.rejects(shelf.commit(changed));
  }
  const offline=previewDirectorDrafts(target,async()=>{throw Error('offline')});
  await assert.rejects(offline.read(actor),/offline/);
});

// Only the separately initialized loopback PostgreSQL fixture can opt in.
// No Neon credentials, production URLs or DDL are accepted by this test.
if(process.env.ZERO_ISOLATED_DRAFT_TEST==='true')test('real limited sessions see one row, reject stale writes and cannot change the example',async t=>{
  const {Pool}=await import('pg');
  const pool=(user:string)=>{
    const db=new Pool({host:'127.0.0.1',port:5432,database:'zero_preview',user,
      options:'-c neon.project_id=test-dev -c neon.branch_id=br-dev -c neon.endpoint_id=ep-dev'});
    t.after(()=>db.end());
    return db;
  };
  const editor=pool('zero_preview_owner');
  const runtime=pool('zero_iphone_drafts');
  const query=async(sql:string,args:string[])=>(await runtime.query(sql,args)).rows;
  assert.equal((await editor.query('select count(*)::int as n from zero_director.draft_shelf')).rows[0].n,2);
  assert.deepEqual((await runtime.query('select shelf from zero_director.draft_shelf')).rows,[{shelf:'iphone'}]);
  await assert.rejects(runtime.query('select * from zero_restore_probe.fixture'));
  await assert.rejects(runtime.query('delete from zero_director.draft_shelf'));
  await assert.rejects(runtime.query("update zero_director.draft_shelf set shelf='example'"));
  assert.equal((await runtime.query("update zero_director.draft_shelf set revision=1 where shelf='example'")).rowCount,0);
  await assert.rejects(previewDirectorDrafts(target,async(sql,args)=>(await editor.query(sql,args)).rows).read(actor));
  for(const key of ['project','branch','endpoint']){
    await assert.rejects(previewDirectorDrafts({...target,[key]:target[key]+'-other'},query).read(actor));
  }
  const db=previewDirectorDrafts(target,query);
  const [a,b]=await Promise.all([db.read(actor),db.read(actor)]);
  assert.deepEqual(a.book,emptyDirectorDrafts());
  assert.equal((await Promise.all([a.commit(changed),b.commit(changed)])).filter(Boolean).length,1);
  assert.deepEqual((await db.read(actor)).book,changed);
  const row=await editor.query("select revision::text,entries from zero_director.draft_shelf where shelf='example'");
  assert.deepEqual(row.rows,[{revision:'0',entries:[]}]);
  await editor.query('GRANT TEMPORARY ON DATABASE zero_preview TO zero_iphone_drafts');
  await assert.rejects(db.read(actor));
});
