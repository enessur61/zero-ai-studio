import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,readdir,lstat} from 'node:fs/promises';
import {resolve,dirname,extname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const [dist,editor,record,target] = process.argv.slice(2).map(p=>resolve(p));
assert(dist && editor && record && target);
const here=dirname(fileURLToPath(import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const previous=JSON.parse(await readFile(record,'utf8'));
const manifest={},contentTypes={},checksums={};
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.txt':'text/plain','.md':'text/plain','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg',
  '.woff2':'font/woff2','.wasm':'application/wasm','.webmanifest':'application/manifest+json'};
await mkdir(target,{mode:0o700});
async function add(path,bytes) {
  const ext=extname(path);
  const url='/'+path;
  assert(types[ext] && !manifest[url] && !path.includes('..') && /^[\w./-]+$/.test(path));
  assert(bytes.length>0&&bytes.length<=25*1024**2);
  if (ext==='.wasm') {
    const expected=path.includes('espeak-ng-')?'espeak-ng/dist/espeak-ng.wasm':'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm';
    assert.equal(sha(bytes),sha(await readFile(resolve(here,'../../node_modules',expected))));
  } else {
    assert(!/(?:postgres(?:ql)?:\/\/|AGE-SECRET-KEY-|-----BEGIN (?:OPENSSH |RSA )?PRIVATE KEY-----|github_pat_|ghp_\w{30}|sk-(?:proj-)?[a-zA-Z0-9_-]{38,}|@gmail\.com|\.neon\.tech\b|\.onrender\.com\b|\/workspace\/zero-ai-studio\/)/.test(bytes.toString('utf8')),path);
  }
  const hash=sha(bytes.toString('base64')+ext.slice(1)).slice(0,32);
  manifest[url]={hash,size:bytes.length};
  checksums[url]=sha(bytes);
  contentTypes[url]=types[ext];
  if (path.startsWith('film/')) {
    assert.deepEqual(manifest[url],previous.manifest[url]);
    assert.equal(contentTypes[url],previous.contentTypes[url]);
  }
  await mkdir(join(target,dirname(path)),{recursive:true,mode:0o700});
  await writeFile(join(target,path),bytes,{flag:'wx',mode:0o600});
}

// Serve the original typefaces locally. No font requests to third parties.
let fontCSS='';
for (const [family,name,weights] of [['Manrope','manrope','200 800'],['Plus Jakarta Sans','plus-jakarta-sans','200 800'],['JetBrains Mono','jetbrains-mono','100 800']]) {
  const dir=resolve(here,'node_modules/@fontsource-variable',name);
  const font=await readFile(join(dir,'files',name+'-latin-wght-normal.woff2'));
  const dest='assets/'+name+'-'+sha(font).slice(0,12)+'.woff2';
  await add(dest,font);
  await add('licenses/'+name+'-OFL.txt',await readFile(join(dir,'LICENSE')));
  fontCSS+="@font-face{font-family:'"+family+"';font-style:normal;font-weight:"+weights+";font-display:swap;src:url('/"+dest+"') format('woff2')}\n";
}
const css='assets/fonts-'+sha(fontCSS).slice(0,12)+'.css';
await add(css,Buffer.from(fontCSS));

// WebKit can request a web manifest without the Access cookie even when the
// link specifies use-credentials. Embed the manifest in the protected HTML.
// With a data URL all relative entries must use the real, fixed studio origin.
const origin='https://app.zero-ai-studio.workers.dev';
const pwa=JSON.parse(await readFile(join(dist,'manifest.webmanifest'),'utf8'));
for (const name of ['id','scope','start_url']) {
  assert.equal(pwa[name],'/');
  pwa[name]=origin+'/';
}
for (const icon of pwa.icons) {
  assert(icon.src.startsWith('/icons/'));
  icon.src=origin+icon.src;
}
const manifestURL='data:application/manifest+json;base64,'+Buffer.from(JSON.stringify(pwa)).toString('base64');

for (const path of (await readdir(dist,{recursive:true})).sort()) {
  const src=join(dist,path),info=await lstat(src);
  if (info.isDirectory()) continue;
  assert(info.isFile() && /^(?:assets\/|licenses\/|icons\/|index\.html$|manifest\.webmanifest$|sw\.js$)/.test(path));
  let bytes=await readFile(src);
  if (path==='index.html') {
    const html=bytes.toString('utf8')
      .replace('<link rel="manifest" href="/manifest.webmanifest"','<link rel="manifest" href="'+manifestURL+'"')
      .replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com".*?rel="stylesheet"\s*\/>/s,
      '<meta name="zero-deployment" content="cloudflare" />\n    <link rel="stylesheet" href="/'+css+'" />');
    assert(html.includes('name="zero-deployment"') && !html.includes('https://fonts.') && html.includes(manifestURL));
    bytes=Buffer.from(html);
  }
  await add(path,bytes);
}
for (const path of Object.keys(previous.manifest).sort()) {
  assert(path.startsWith('/film/') && !path.includes('..'));
  await add(path.slice(1),await readFile(join(editor,path)));
}
assert(previous.entries+1===Object.keys(previous.manifest).length);
for (const key of ['/index.html','/sw.js','/manifest.webmanifest','/film/index.html','/film/offline.js']) assert(manifest[key]);
const filmHeaders=(await readFile(join(editor,'_headers'),'utf8')).trim();
assert(filmHeaders.startsWith('/*\n  Content-Security-Policy:')&&filmHeaders.includes("connect-src 'self' blob:"));
const mainPolicy="default-src 'none'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data: wss://app.zero-ai-studio.workers.dev https://huggingface.co https://*.huggingface.co https://*.hf.co https://cdn.jsdelivr.net https://raw.githubusercontent.com/mlc-ai/; manifest-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'";
const headers=[
  '/*','  X-Frame-Options: DENY','  X-Content-Type-Options: nosniff','  X-Robots-Tag: noindex, nofollow','  Referrer-Policy: no-referrer',
  '  Cache-Control: private, no-store','  Strict-Transport-Security: max-age=31536000',
  '/film/*',...filmHeaders.split('\n').filter(l=>/^  (?:Content-Security|Permissions)-Policy:/.test(l)),
  ...['/','/index.html','/assets/*','/sw.js'].flatMap(p=>[p,'  Content-Security-Policy: '+mainPolicy,
    '  Permissions-Policy: camera=(self), microphone=(self), geolocation=(), payment=()', '  Cross-Origin-Opener-Policy: same-origin']),
].join('\n')+'\n';
assert(!headers.includes("'unsafe-eval'") && headers.includes("'wasm-unsafe-eval'"));
assert(headers.split('\n').every(l=>l.length<2000));
assert(Object.keys(manifest).length<20000);
const config={html_handling:'auto-trailing-slash',not_found_handling:'none',run_worker_first:false};
await writeFile(target+'.headers',headers,{flag:'wx',mode:0o600});
await writeFile(target+'.json',JSON.stringify({manifest,checksums,contentTypes,config,mainPolicy}),{flag:'wx',mode:0o600});
console.log(JSON.stringify({files:Object.keys(manifest).length,film:Object.keys(previous.manifest).length,bytes:Object.values(manifest).reduce((n,i)=>n+i.size,0),identity:sha(JSON.stringify(checksums))}));
