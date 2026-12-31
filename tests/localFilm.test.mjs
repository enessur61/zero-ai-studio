import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdtemp,rm,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {buildLocalFilm} from '../tools/development/buildLocalFilm.mjs';
import {readExample} from '../src/zero/workspace/localFilm/files.ts';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const scope='https://studio.example/film/';
const url=path=>new URL(path,scope).href;
const read=path=>readFile(new URL('../src/zero/workspace/localFilm/'+path,import.meta.url),'utf8');

test('only the local editor and its licensed, pinned dependencies enter the portable build',async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'zero-local-'));
  const dest=join(tmp,'film');
  try{
    await writeFile(join(tmp,'ignored.private'),'EXCLUDE_PRIVATE_FILE');
    const report=await buildLocalFilm(dest);
    const all=await readdir(dest,{recursive:true});
    const config=(await readFile(join(dest,'offline.js'),'utf8')).split('\n')[0];
    const release=JSON.parse(config.slice('const RELEASE='.length,-1));
    assert.equal(report.id,release.id);
    assert.ok(report.largest<25*1024*1024);
    assert.ok(release.files.some(item=>item.path.startsWith('assets/browserAacExport-')));
    assert.ok(release.files.some(item=>item.path.startsWith('assets/expose-')));
    const allowed=['_headers','offline.js','assets',...release.files.map(item=>item.path)];
    assert.deepEqual(all.sort(),allowed.sort());
    const manifest=JSON.parse(await readFile(join(dest,'manifest.webmanifest'),'utf8'));
    assert.equal(manifest.scope,'./');
    assert.equal(manifest.start_url,'./');
    for(const entry of release.files){
      const bytes=await readFile(join(dest,entry.path));
      assert.equal(bytes.length,entry.bytes);
      assert.equal(digest(bytes),entry.sha);
      assert.doesNotMatch(entry.path,/sample|\.map$|\.env|\.sql|\.zero$|\.mp4$/);
      if(entry.type==='text/javascript'||entry.type==='text/html'){
        assert.doesNotMatch(bytes.toString(),/\/api\/|postgres(ql)?:\/\/|EXCLUDE_PRIVATE_FILE|neondb_owner|cloudflare\.com|onrender\.com/);
      }
    }
    await assert.rejects(buildLocalFilm(dest),/new output/);
    const invalid=join(tmp,'other');
    await writeFile(join(tmp,'Nacht.jpg'),Buffer.alloc(79614));
    await assert.rejects(buildLocalFilm(invalid,tmp),/Wrong original/);
    await assert.rejects(readdir(invalid),{code:'ENOENT'});
    assert.equal(await readFile(join(tmp,'ignored.private'),'utf8'),'EXCLUDE_PRIVATE_FILE');
  }finally{await rm(tmp,{recursive:true,force:true});}
});

test('static delivery parts reassemble one exact file and fail on corruption, extra bytes or cancellation',async t=>{
  const parts=['prior','next'].map((value,index)=>({
    file:'sample/film-'+index+'.bin',bytes:value.length,sha:digest(value),
  }));
  const file={parts,name:'original.mp4',type:'video/mp4',sha:digest('priornext'),bytes:9};
  const calls=[];
  const data=['prior','next'];
  let mime='application/octet-stream';
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    assert.equal(init.redirect,'error');
    assert.equal(init.mode,'same-origin');
    assert.equal(init.credentials,'same-origin');
    calls.push(path);
    const i=parts.findIndex(p=>'./'+p.file===path);
    return new Response(data[i],{headers:{'content-type':mime}});
  });
  const reader=(entry=file,signal=new AbortController().signal)=>readExample(entry,signal);
  const loaded=await reader();
  assert.equal(loaded.name,file.name);
  assert.equal(loaded.type,'video/mp4');
  assert.equal(await loaded.text(),'priornext');
  assert.deepEqual(calls,['./sample/film-0.bin','./sample/film-1.bin']);
  await assert.rejects(reader({...file,parts:[...parts].reverse()}),/unvollständig/);
  for(const damaged of ['nExt','nex','next!']){
    data[1]=damaged;
    await assert.rejects(reader(),/unvollständig/);
  }
  mime='text/html';
  await assert.rejects(reader(),/unvollständig/);
  const before=calls.length;
  await assert.rejects(reader(file,AbortSignal.abort()),{name:'AbortError'});
  for(const path of ['/api/secret','../media','https://foreign.example/film','sample/film-0.bin?x']){
    await assert.rejects(reader({...file,parts:[{...parts[0],file:path}]}),/unvollständig/);
  }
  assert.equal(calls.length,before);
});

async function harness(){
  const files=new Map([['index.html','<h1>ZERO</h1>'],['assets/film.js','void 0'],['assets/test.bin','xyz']]);
  const release={id:'a',policy:"default-src 'none'",files:[...files].map(([path,data])=>({
    path,sha:digest(data),bytes:data.length,type:'text/plain',
  }))};
  const events=new Map(),storage=new Map(),calls=[];
  const self={registration:{scope},clients:{async claim(){}},addEventListener:(type,fn)=>events.set(type,fn)};
  const conditions={full:false,wrong:false,redirect:false,offline:false};
  const caches={
    async keys(){return [...storage.keys()];},
    async delete(name){return storage.delete(name);},
    async match(key,{cacheName}){return storage.get(cacheName)?.get(key)?.clone();},
    async open(name){
      if(!storage.has(name))storage.set(name,new Map());
      const map=storage.get(name);
      return {
        async put(key,value){
          if(conditions.full)throw new DOMException('No space','QuotaExceededError');
          map.set(key,value);
        },
        async keys(){return [...map.keys()].map(url=>({url}));},
      };
    },
  };
  const fetch=async(address,init)=>{
    assert.equal(init.redirect,'error');
    assert.equal(init.mode,'same-origin');
    assert.ok(address.startsWith(scope));
    calls.push(address);
    if(conditions.offline)throw Error('offline');
    if(conditions.redirect&&address===url('index.html'))throw Error('redirect');
    const path=address.slice(scope.length)||'index.html';
    if(conditions.wrong&&path==='assets/test.bin')return new Response('abc');
    if(!files.has(path))throw Error('unexpected fetch');
    return new Response(files.get(path));
  };
  vm.runInNewContext(await read('offline.js'),{self,fetch,Response,caches,crypto,URL,RELEASE:release});
  function dispatch(type,data={}){
    let completed;
    const waitUntil=work=>{completed=work;};
    events.get(type)({waitUntil,respondWith:waitUntil,...data});
    return completed;
  }
  const get=(address,init={})=>dispatch('fetch',{request:new Request(address,init)});
  async function ready(repair=false,entry=url('assets/film.js')){
    let value;
    await dispatch('message',{data:{type:'ZERO_FILM_STATUS',entry,repair},ports:[{postMessage:m=>{value=m.ready;}}]});
    return value;
  }
  return {dispatch,get,conditions,storage,calls,ready};
}

test('offline worker stays within its verified files and leaves private routes and other caches alone',async()=>{
  const {dispatch,get,conditions,storage,calls,ready}=await harness();
  conditions.redirect=true;
  const other='zero-local-film-v1:https://studio.example/other/:b';
  storage.set(other,new Map());
  storage.set('zero-ai-studio-shell-v1',new Map());
  await dispatch('install');await dispatch('activate');
  assert.equal(await ready(),true);
  assert.equal(await ready(false,url('assets/new.js')),false);
  assert.ok(storage.has(other)&&storage.has('zero-ai-studio-shell-v1'));
  const count=calls.length;
  conditions.offline=true;
  for(const path of ['','index.html','assets/film.js','assets/test.bin']){
    const response=await get(url(path));
    assert.equal(response.status,200);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  }
  for(const path of ['../api/auth/status','../studio','file.zero','index.html?private=1','https://other.example/']){
    assert.equal(get(url(path)),undefined);
  }
  assert.equal(get(scope,{method:'POST'}),undefined);
  assert.equal(get(scope,{headers:{Range:'bytes=0-1'}}),undefined);
  assert.equal(calls.length,count);
  const cache=storage.get('zero-local-film-v1:'+scope+':a');
  cache.delete(url('assets/test.bin'));
  assert.equal(await ready(),false);
  assert.equal(await ready(true),false);
  conditions.offline=false;
  assert.equal(await ready(true),true);
  assert.equal(calls.at(-1),url('assets/test.bin'));
  assert.equal(await (await get(url('assets/test.bin'))).text(),'xyz');
});

test('a full device or incorrect asset never publishes a partial installation or removes a previous release',async()=>{
  for(const reason of ['wrong','full']){
    const {conditions,storage,dispatch}=await harness();
    const previous='zero-local-film-v1:'+scope+':prior';
    storage.set(previous,new Map());
    conditions[reason]=true;
    await assert.rejects(dispatch('install'),reason==='wrong'?/Wrong file/:/No space/);
    assert.deepEqual([...storage.keys()],[previous]);
  }
});
