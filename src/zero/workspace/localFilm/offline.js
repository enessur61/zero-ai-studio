// The generated RELEASE pins each file. KIT contains only the core and
// optional cover, so installation never depends on a second HTML request,
// an authenticated background fetch, or availability of example media.
const scope=self.registration.scope;
// The previous format stored a combined example. Do not remove its data.
const prefix='zero-local-film-v2:'+scope+':';
const name=prefix+RELEASE.id;
const files=new Map(RELEASE.files.map(file=>[new URL(file.path,scope).href,file]));
const index=new URL('index.html',scope).href;
const media=[...files].filter(([,file])=>file.media);
const core=[...files].filter(([,file])=>!file.media);

function reason(error){
  if(error?.name==='QuotaExceededError')return 'quota';
  if(error?.name==='SecurityError'||error?.name==='NotAllowedError')return 'blocked';
  if(['login','format','unsupported','timeout','network'].includes(error?.message))return error.message;
  return 'storage';
}

async function verified(file,stream){
  const bytes=new Uint8Array(file.bytes);
  const reader=stream.getReader();
  let at=0,complete=false;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done){complete=true;break;}
      if(value.length>bytes.length-at)throw Error('format');
      bytes.set(value,at);
      at+=value.length;
    }
  }finally{
    if(!complete)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  if(at!==bytes.length)throw Error('format');
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  const sha=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  if(sha!==file.sha)throw Error('format');
  return new Response(bytes,{headers:{
    'Content-Type':file.type,'Content-Length':String(file.bytes),'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':RELEASE.policy,'Referrer-Policy':'no-referrer',
    'X-Zero-Film':RELEASE.id,
  }});
}

async function unpack(file){
  if(typeof DecompressionStream==='undefined')throw Error('unsupported');
  if(file.media||!Object.hasOwn(KIT,file.path))throw Error('format');
  const data=Uint8Array.from(atob(KIT[file.path]),c=>c.charCodeAt(0));
  const body=new Response(data).body.pipeThrough(new DecompressionStream('gzip'));
  return verified(file,body);
}

async function download(url,file){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),45000);
  try{
    const reply=await fetch(url,{mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal});
    if([401,403].includes(reply.status)||reply.headers.get('content-type')?.startsWith('text/html'))throw Error('login');
    if(reply.status!==200||reply.redirected||!reply.body)throw Error('network');
    return await verified(file,reply.body);
  }catch(error){
    if(controller.signal.aborted)throw Error('timeout');
    if(['login','format'].includes(error?.message))throw error;
    throw Error('network');
  }finally{clearTimeout(timeout);}
}

async function prepare(store,group,existing,port){
  for(const [url,file] of group){
    if(existing.has(url))continue;
    await store.put(url,file.media?await download(url,file):await unpack(file));
    existing.add(url);
    port?.postMessage({done:group.filter(([path])=>existing.has(path)).length,total:group.length});
  }
}

self.addEventListener('install',event=>{
  // Only this version's cache may be rolled back. Never replace a live edit.
  event.waitUntil((async()=>{
    try{await prepare(await caches.open(name),core,new Set());}
    catch(error){
      try{
        const windows=await self.clients.matchAll({includeUncontrolled:true,type:'window'});
        for(const client of windows)if(client.url.startsWith(scope)){
          client.postMessage({type:'ZERO_FILM_INSTALL_ERROR',reason:reason(error)});
        }
      }catch{}
      await caches.delete(name).catch(()=>{});
      throw error;
    }
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==name)await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message',event=>{
  if(event.data?.type!=='ZERO_FILM_STATUS'||!event.ports[0])return;
  if(event.source?.url&&!event.source.url.startsWith(scope))return;
  const port=event.ports[0];
  event.waitUntil((async()=>{
    if(!files.has(event.data.entry)){
      port.postMessage({ready:false,reason:'version'});return;
    }
    const store=await caches.open(name);
    const present=new Set((await store.keys()).map(key=>key.url));
    if(event.data.repair===true)await prepare(store,core,present,port);
    const ready=core.every(([url])=>present.has(url));
    if(ready&&event.data.example===true)await prepare(store,media,present,port);
    const keys=new Set((await store.keys()).map(key=>key.url));
    port.postMessage({
      ready:core.every(([url])=>keys.has(url)),id:RELEASE.id,
      example:media.length>0&&media.every(([url])=>keys.has(url)),
    });
  })().catch(error=>port.postMessage({ready:false,reason:reason(error)})));
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||request.headers.has('range'))return;
  const key=request.url===scope?index:request.url;
  const file=files.get(key);
  if(!file)return;
  event.respondWith((async()=>{
    let cached;
    try{cached=await caches.match(key,{cacheName:name});}catch{}
    if(cached)return cached;
    // Explicit, one-off playback does not opt in to retaining the example.
    // The editor separately verifies the part and the final joined file.
    if(file.media)return fetch(request);
    const restored=await unpack(file);
    try{await (await caches.open(name)).put(key,restored.clone());}catch{}
    return restored;
  })());
});
