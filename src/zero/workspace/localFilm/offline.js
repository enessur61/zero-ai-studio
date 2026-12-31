// The static builder prepends a content-addressed RELEASE. There is no API
// fallback, root-level routing or runtime cache of user files or sessions.
const scope=self.registration.scope;
const prefix='zero-local-film-v1:'+scope+':';
const name=prefix+RELEASE.id;
const files=new Map(RELEASE.files.map(file=>[new URL(file.path,scope).href,file]));
const index=new URL('index.html',scope).href;

async function verified(file,response){
  if(response.status!==200||response.redirected||response.type==='opaque'||!response.body)throw Error('Missing file');
  const bytes=new Uint8Array(file.bytes);
  const reader=response.body.getReader();
  let at=0,complete=false;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done){complete=true;break;}
      if(value.length>bytes.length-at)throw Error('Bad length');
      bytes.set(value,at);
      at+=value.length;
    }
  }finally{
    if(!complete)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  if(at!==bytes.length)throw Error('Truncated file');
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  const sha=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  if(sha!==file.sha)throw Error('Wrong file');
  // Drop all origin-specific headers including cookies and encoding. The
  // body has already been decoded and corresponds to our immutable build.
  return new Response(bytes,{headers:{
    'Content-Type':file.type,'Content-Length':String(file.bytes),'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':RELEASE.policy,'Referrer-Policy':'no-referrer',
  }});
}

async function retrieve(url,file){
  const init={mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store'};
  // Static hosts may canonicalize /index.html to /. Try only that exact
  // sibling URL. Both representations must match the pinned HTML bytes.
  let response;
  try{response=await fetch(url,init);}
  catch(error){if(url!==index)throw error;}
  if(url===index&&(!response||response.status===404))response=await fetch(scope,init);
  return verified(file,response);
}

async function prepare(unchanged){
  const store=await caches.open(name);
  for(const [url,file] of files){
    if(unchanged?.has(url))continue;
    await store.put(url,await retrieve(url,file));
  }
}
self.addEventListener('install',event=>{
  // A new release gets its own cache. Never replace an active edit in place.
  event.waitUntil(prepare().catch(async error=>{
    await caches.delete(name);
    throw error;
  }));
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==name)await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message',event=>{
  if(event.data?.type!=='ZERO_FILM_STATUS'||!event.ports[0])return;
  const port=event.ports[0];
  event.waitUntil((async()=>{
    const store=await caches.open(name);
    const available=new Set((await store.keys()).map(key=>key.url));
    const current=files.has(event.data.entry);
    if(current&&event.data.repair===true)await prepare(available);
    const present=event.data.repair===true?new Set((await store.keys()).map(key=>key.url)):available;
    port.postMessage({ready:current&&[...files.keys()].every(url=>present.has(url))});
  })().catch(()=>port.postMessage({ready:false})));
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||request.headers.has('range'))return;
  const key=request.url===scope?index:request.url;
  if(!files.has(key))return;
  event.respondWith((async()=>{
    const cached=await caches.match(key,{cacheName:name});
    if(cached)return cached;
    // Storage can be evicted independently of the registration. Repair
    // only a pinned, verified asset, and let it work even if storage is full.
    const restored=await retrieve(key,files.get(key));
    try{await (await caches.open(name)).put(key,restored.clone());}catch{}
    return restored;
  })());
});
