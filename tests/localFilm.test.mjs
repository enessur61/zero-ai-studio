import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {readFile,mkdtemp,rm,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {buildCloudflareFilm,buildLocalFilm} from '../tools/development/buildLocalFilm.mjs';
import {readExample} from '../src/zero/workspace/localFilm/files.ts';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const scope='https://studio.example/film/';
const url=path=>new URL(path,scope).href;
const read=path=>readFile(new URL('../src/zero/workspace/localFilm/'+path,import.meta.url),'utf8');

test('the main host reserves /film/ for local storage and never routes API requests to the editor',async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'zero-assets-'));
  const dest=join(tmp,'web');
  try{
    await writeFile(join(tmp,'.env'),'EXCLUDE_PRIVATE_FILE');
    const {manifest,contentTypes,config,entries}=await buildCloudflareFilm(dest);
    assert.deepEqual((await readdir(dest)).sort(),['_headers','_redirects','film']);
    assert.equal(await readFile(join(dest,'_redirects'),'utf8'),'/ /film/ 302\n');
    const headers=await readFile(join(dest,'_headers'),'utf8');
    assert.match(headers,/Content-Security-Policy: .*frame-ancestors 'none'/);
    assert.match(headers,/Cache-Control: private, no-store/);
    assert.deepEqual(config,{html_handling:'auto-trailing-slash',not_found_handling:'none',run_worker_first:false});
    assert.equal(Object.keys(manifest).length,entries+1);
    assert.equal(contentTypes['/film/offline.js'],'text/javascript');
    assert.equal(contentTypes['/film/index.html'],'text/html');
    assert.equal(contentTypes['/film/manifest.webmanifest'],'application/manifest+json');
    assert.deepEqual(Object.keys(manifest).sort(),(await readdir(join(dest,'film'),{recursive:true})).filter(s=>s!=='assets').map(s=>'/film/'+s).sort());
    for(const [path,{hash,size}] of Object.entries(manifest)){
      assert.match(path,/^\/film\//);
      assert.doesNotMatch(path,/sample|speech|\.map$|\.env|\.zero$|\.mp4$|\/api\/|_headers|_redirects/);
      const body=await readFile(join(dest,path));
      assert.equal(size,body.length);
      assert.equal(hash,digest(body.toString('base64')+path.split('.').at(-1)).slice(0,32));
      assert.doesNotMatch(body.toString(),/EXCLUDE_PRIVATE_FILE/);
    }
    await assert.rejects(buildCloudflareFilm(dest),/new output/);
  }finally{await rm(tmp,{recursive:true,force:true});}
});

test('only the local editor and its licensed, pinned dependencies enter the portable build',async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'zero-local-'));
  const dest=join(tmp,'film');
  try{
    await writeFile(join(tmp,'ignored.private'),'EXCLUDE_PRIVATE_FILE');
    const report=await buildLocalFilm(dest);
    const all=await readdir(dest,{recursive:true});
    const [config,body]=(await readFile(join(dest,'offline.js'),'utf8')).split('\n');
    const kit=JSON.parse(body.slice('const KIT='.length,-1));
    const release=JSON.parse(config.slice('const RELEASE='.length,-1));
    assert.equal(report.id,release.id);
    assert.ok(report.largest<25*1024*1024);
    assert.ok(report.offlineBytes<3_000_000);
    assert.equal(report.optionalBytes,0);
    assert.equal(report.storyBytes,0);
    assert.equal(report.voiceBytes,0);
    const entry=release.files.find(item=>/^assets\/index-.*\.js$/.test(item.path));
    const js=await readFile(join(dest,entry.path),'utf8');
    assert.doesNotMatch(js,/\bimport\s*\(/);
    assert.match(js,/ZERO-Zeichnungen/);
    assert.equal(Object.keys(kit).length,release.files.length);
    const allowed=['_headers','offline.js','assets',...release.files.map(item=>item.path)];
    assert.deepEqual(all.sort(),allowed.sort());
    const manifest=JSON.parse(await readFile(join(dest,'manifest.webmanifest'),'utf8'));
    assert.equal(manifest.scope,'./');
    assert.equal(manifest.start_url,'./');
    for(const entry of release.files){
      const bytes=await readFile(join(dest,entry.path));
      assert.equal(bytes.length,entry.bytes);
      assert.deepEqual(gunzipSync(Buffer.from(kit[entry.path],'base64')),bytes);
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

test('the private opt-in voice is a separate pinned worker, never included in the initial offline kit',async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'zero-local-voice-'));
  const dest=join(tmp,'fresh');
  try{
    await assert.rejects(buildLocalFilm(dest,undefined,false,undefined,true),/private Apple/);
    const bad=join(tmp,'invalid.zero');
    await writeFile(bad,'bad');
    await assert.rejects(buildLocalFilm(dest,undefined,true,undefined,false,bad),/Missing episode/);
    await assert.rejects(buildLocalFilm(dest,undefined,true,undefined,false,undefined,bad),/Missing episode one/);
    await assert.rejects(buildLocalFilm(dest,undefined,true,tmp),/ENOENT|Missing dialogue/);
    const report=await buildLocalFilm(dest,undefined,true,undefined,true);
    const [header,data]=(await readFile(join(dest,'offline.js'),'utf8')).split('\n');
    const kit=JSON.parse(data.slice('const KIT='.length,-1));
    const release=JSON.parse(header.slice('const RELEASE='.length,-1));
    const voice=release.files.filter(f=>f.speech);
    assert.equal(voice.length,3);
    assert.ok(report.voiceBytes>18_000_000&&report.voiceBytes<19_000_000);
    assert.ok(report.offlineBytes<3_000_000);
    assert.equal(report.storyBytes,0);
    assert.ok(!release.files.some(f=>f.media));
    assert.ok(!release.files.some(f=>f.path==='manifest.webmanifest'));
    assert.equal(voice.find(f=>f.path.endsWith('.wasm')).sha,'10d24bb7e4124e983aa9cd8cd96c52c8ea4b607d81956ec70846684e2827d532');
    for(const f of voice){
      assert.ok(f.path.startsWith('speech/'));
      assert.ok(!Object.hasOwn(kit,f.path));
      assert.equal(digest(await readFile(join(dest,f.path))),f.sha);
    }
    const source=await readFile(join(dest,voice.find(f=>f.path.startsWith('speech/voice-')).path),'utf8');
    assert.doesNotMatch(source,/https?:\/\/|\/api\//);
    assert.match(await readFile(join(dest,'speech/LICENSE.txt'),'utf8'),/GPL-3\.0-or-later/);
  }finally{await rm(tmp,{recursive:true,force:true});}
});

async function harness({voice=false}={}){
  const files=new Map([['index.html','<h1>ZERO</h1>'],['assets/film.js','void 0'],['assets/test.bin','xyz'],['sample/film-0.bin','abc'],['sample/film-1.bin','def']]);
  if(voice){files.set('speech/voice-test.js','test');files.set('sample/episode-0.bin','book');}
  const release={id:'a',policy:"default-src 'none'",files:[...files].map(([path,data])=>({
    path,sha:digest(data),bytes:data.length,type:'text/plain',media:path.startsWith('sample/film-'),
    story:path.includes('/episode-'),speech:path.startsWith('speech/'),
  }))};
  const events=new Map(),storage=new Map(),calls=[],alerts=[];
  const self={registration:{scope},clients:{async claim(){},async matchAll(){
    return [{url:scope,postMessage:event=>alerts.push(event.reason)}];
  }},addEventListener:(type,fn)=>events.set(type,fn)};
  const conditions={full:false,wrong:false,login:false,offline:false};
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
    const path=address.slice(scope.length)||'index.html';
    if(conditions.login&&path==='sample/film-1.bin')return new Response('sign in',{status:401});
    if(!files.has(path))throw Error('unexpected fetch');
    return new Response(files.get(path));
  };
  const kit={};
  for(const [path,data] of files)if(!path.startsWith('sample/')&&!path.startsWith('speech/')){
    Object.defineProperty(kit,path,{get:()=>gzipSync(conditions.wrong?'corrupt':data).toString('base64')});
  }
  vm.runInNewContext(await read('offline.js'),{self,fetch,Response,caches,crypto,URL,
    setTimeout,clearTimeout,AbortController,atob,DecompressionStream,RELEASE:release,KIT:kit});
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
  return {dispatch,get,conditions,storage,calls,ready,alerts};
}

test('offline worker stays within its verified files and leaves private routes and other caches alone',async()=>{
  const {dispatch,get,conditions,storage,calls,ready}=await harness();
  conditions.offline=true;
  const other='zero-local-film-v2:https://studio.example/other/:b';
  const older='zero-local-film-v1:'+scope+':previous';
  storage.set(older,new Map());
  storage.set(other,new Map());
  storage.set('zero-ai-studio-shell-v1',new Map());
  await dispatch('install');await dispatch('activate');
  assert.equal(await ready(),true);
  assert.equal(await ready(false,url('assets/new.js')),false);
  assert.ok(storage.has(other)&&storage.has(older)&&storage.has('zero-ai-studio-shell-v1'));
  const count=calls.length;
  conditions.offline=true;
  const starts=['','index.html'].flatMap(base=>['','?dialog=40','?dialog=41','?dialog=42','?dialog=43']
    .flatMap(query=>[base+query,base+query+'#anime-dialog']));
  for(const path of [...starts,'assets/film.js','assets/test.bin']){
    const response=await get(url(path));
    assert.equal(response?.status,200,path);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    if(starts.includes(path))assert.equal(await response.text(),'<h1>ZERO</h1>');
  }
  for(const path of ['../api/auth/status','../studio','file.zero','index.html?private=1','?private=1','?dialog=44',
    ...[40,41,42,43].flatMap(n=>['?dialog='+n+'&x=1','index.html?dialog='+n+'&x=1']),
    '?dialog=43&dialog=43','?code=login','assets/film.js?dialog=40','https://other.example/']){
    assert.equal(get(url(path)),undefined);
  }
  assert.equal(get(scope,{method:'POST'}),undefined);
  assert.equal(get(scope,{headers:{Range:'bytes=0-1'}}),undefined);
  assert.equal(calls.length,count);
  const cache=storage.get('zero-local-film-v2:'+scope+':a');
  cache.delete(url('assets/test.bin'));
  assert.equal(await ready(),false);
  assert.equal(await ready(true),true);
  assert.deepEqual(calls,[]);
  assert.equal(await (await get(url('assets/test.bin'))).text(),'xyz');
});

test('an offline update rechecks saved film blocks, discards corrupt samples and leaves unrelated projects alone',async()=>{
  for(const full of [false,true]){
    const {conditions,storage,dispatch,calls,get,ready}=await harness();
    conditions.offline=true;
    const prefix='zero-local-film-v2:'+scope+':';
    const old=new Map([[url('sample/film-0.bin'),new Response('abc')],[url('sample/film-1.bin'),new Response('bad')],
      [url('index.html'),new Response('stale')],[url('sample/unsupported.bin'),new Response('user')]]);
    storage.set(prefix+'previous',old);
    await dispatch('install');
    conditions.full=full;
    await dispatch('activate');
    assert.equal(await ready(),true);
    assert.equal((await get(scope)).headers.get('X-Zero-Film'),'a');
    assert.equal(storage.has(prefix+'previous'),full);
    const fresh=storage.get(prefix+'a');
    assert.equal(fresh.has(url('sample/film-0.bin')),!full);
    assert.equal(fresh.has(url('sample/film-1.bin')),false);
    assert.equal(fresh.has(url('sample/unsupported.bin')),false);
    if(!full)assert.equal(await (await get(url('sample/film-0.bin'))).text(),'abc');
    assert.deepEqual(calls,[]);
  }
});

test('a full device or incorrect asset never publishes a partial installation or removes a previous release',async()=>{
  for(const reason of ['wrong','full']){
    const {conditions,storage,dispatch,alerts}=await harness();
    const previous='zero-local-film-v2:'+scope+':prior';
    storage.set(previous,new Map());
    conditions[reason]=true;
    await assert.rejects(dispatch('install'),reason==='wrong'?/format/:/No space/);
    assert.deepEqual(alerts,[reason==='wrong'?'format':'quota']);
    assert.deepEqual([...storage.keys()],[previous]);
  }
});

test('optional film stops at a login page, preserves offline tools and resumes at the missing part',async()=>{
  const {dispatch,get,conditions,calls,ready}=await harness();
  const messages=[];
  const request=async()=>dispatch('message',{data:{type:'ZERO_FILM_STATUS',entry:url('assets/film.js'),example:true},
    source:{url:scope},ports:[{postMessage:message=>messages.push(message)}]});
  await dispatch('install');await dispatch('activate');
  assert.deepEqual(calls,[]);
  conditions.login=true;
  await request();
  assert.equal(messages.at(-1).reason,'login');
  assert.equal(await ready(),true);
  assert.equal((await get(scope)).headers.get('X-Zero-Film'),'a');
  conditions.login=false;
  await request();
  assert.equal(messages.at(-1).example,true);
  assert.deepEqual(calls,[url('sample/film-0.bin'),url('sample/film-1.bin'),url('sample/film-1.bin')]);
  conditions.offline=true;
  assert.equal(await (await get(url('sample/film-1.bin'))).text(),'def');
  assert.equal(calls.length,3);
  assert.equal(await ready(),true);
});

test('an optional speech install and the editable pilot request only their own pinned files',async()=>{
  const {dispatch,get,storage,calls,conditions}=await harness({voice:true});
  await dispatch('install');await dispatch('activate');
  assert.deepEqual(calls,[]);
  let result;
  const request=async speech=>dispatch('message',{source:{url:scope},data:{type:'ZERO_FILM_STATUS',entry:url('assets/film.js'),speech},
    ports:[{postMessage:m=>{result=m;}}]});
  await request(false);
  assert.equal(result.speech,false);
  await request(true);
  assert.equal(result.speech,true);
  assert.equal(result.example,false);
  assert.deepEqual(calls,[url('speech/voice-test.js')]);
  const story=url('sample/episode-0.bin');
  assert.equal(await (await get(story)).text(),'book');
  conditions.offline=true;
  assert.equal(await (await get(story)).text(),'book');
  assert.equal(await (await get(url('speech/voice-test.js'))).text(),'test');
  assert.deepEqual(calls,[url('speech/voice-test.js'),story]);
  assert.ok(storage.get('zero-local-film-v2:'+scope+':a').has(story));
});

test('messages from other pages cannot trigger example downloads',async()=>{
  const {dispatch,calls}=await harness();
  await dispatch('install');
  await dispatch('message',{data:{type:'ZERO_FILM_STATUS',entry:url('assets/film.js'),example:true},
    source:{url:url('../studio/')},ports:[{postMessage:()=>assert.fail('wrong scope')}]});
  assert.deepEqual(calls,[]);
});
