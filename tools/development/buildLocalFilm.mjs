// Build the device-only film editor. No public folder, environment files,
// database, provider SDK, session cookie, or online Studio entry point.
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFile,mkdir,writeFile,readdir,rename,rm,mkdtemp,lstat,copyFile} from 'node:fs/promises';
import {dirname,basename,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

const root=fileURLToPath(new URL('../../',import.meta.url));
const source=join(root,'src/zero/workspace/localFilm');
const sha=value=>createHash('sha256').update(value).digest('hex');
const maxPart=8*1024*1024;
const originals=[
  ['poster','Nacht.jpg',79614,'63c4f5e15af0ba898a2a935ff90b043f20bf08aa6b7e0470ef188011f1e799fb'],
  ['film','Nao-Abend-und-Nacht.mp4',26696029,'57c1271bb8518cb0c78111d086e982af34d12768a9172f1b04f84090e36fea52'],
  ['project','Nao-Abend-und-Nacht.zero',26286754,'c7b9d779f2a178a42943fd6d4df699290ef937907cc4f46dda0382942b0c9691'],
];

async function addExample(out,folder){
  await mkdir(join(out,'sample'));
  const manifest={};
  for(const [id,name,bytes,digest] of originals){
    const src=join(folder,name);
    const stat=await lstat(src);
    if(!stat.isFile()||stat.size!==bytes)throw Error('Missing original '+name);
    const data=await readFile(src);
    if(sha(data)!==digest)throw Error('Wrong original '+name);
    if(id==='poster'){
      await writeFile(join(out,'sample',name),data);
      continue;
    }
    const parts=[];
    for(let n=0;n<data.length;n+=maxPart){
      const piece=data.subarray(n,n+maxPart);
      const file='sample/'+id+'-'+parts.length+'.bin';
      await writeFile(join(out,file),piece);
      parts.push({file,bytes:piece.length,sha:sha(piece)});
    }
    manifest[id]={name,bytes,sha:digest,type:id==='film'?'video/mp4':'application/octet-stream',parts};
  }
  return manifest;
}

// Optional original German takes from the owner's approved local film.
// No project path is crawled. Bind roles and words to those exact files.
async function dialogueTakes(folder){
  const expected=[
    ['06-Jaro.wav',85636,'00c4074ec4012837b4717f861334d018f4e5e9ba6931026a8ee8f20309f3f548'],
    ['07-Ida.wav',56192,'ada701353f309b1a49e19a743ba87d56d5599817003e3048a6fae99ef67bc4f9'],
    ['08-Jaro.wav',69260,'20fc8570cc79b0d962ed0a94695b330c8c582f57cd5238bd3f24dd0e0e2f933d'],
  ];
  return Promise.all(expected.map(async([name,size,digest])=>{
    const f=join(folder,name),stat=await lstat(f);
    if(!stat.isFile()||stat.size!==size)throw Error('Missing dialogue recording '+name);
    const bytes=await readFile(f);
    if(sha(bytes)!==digest)throw Error('Wrong dialogue recording '+name);
    return bytes.toString('base64');
  }));
}

// Only the two original editable episodes. Never include a user's project
// just because it happened to be next to one of the source recordings.
async function episode(out,path,index){
  const {digest,bytes}=[
    {digest:'032c65a3b2d4cd80edd60d695068a2dcb772314183c0a4f27e727baff8df3b93',bytes:2328971},
    {digest:'eed64fb6a479caa32347a69bdb76724a1d7d4276ef37682e89942633ca5e8faf',bytes:2407500},
  ][index];
  const file='sample/episode-'+index+'.bin';
  const stat=await lstat(path);
  if(!stat.isFile()||stat.size!==bytes)throw Error('Missing episode');
  const data=await readFile(path);
  if(sha(data)!==digest)throw Error('Wrong episode');
  await mkdir(join(out,'sample'),{recursive:true});
  await writeFile(join(out,file),data);
  return {name:'Nachtpost-0'+(index+1)+'.zero',type:'application/octet-stream',bytes,sha:digest,parts:[{file,bytes,sha:digest}]};
}

// Optional, explicitly requested eSpeak NG runtime for the owner's private
// build. The separate device worker and its two installed files never
// enter the small start kit. The portable default omits the package.
async function rehearsalVoice(out){
  const dir=join(root,'node_modules/espeak-ng');
  const pkg=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
  if(pkg.version!=='1.0.2'||pkg.license!=='GPL-3.0-or-later')throw Error('Unexpected rehearsal runtime');
  const pins=new Set([
    '406c6655a6cacf34d84fc69dc4478c81b71518809080ce2d05df1b706d76429d',
    '10d24bb7e4124e983aa9cd8cd96c52c8ea4b607d81956ec70846684e2827d532',
  ]);
  await build({
    root,base:'./',publicDir:false,configFile:false,envDir:false,mode:'local-film',logLevel:'error',
    build:{outDir:out,emptyOutDir:false,sourcemap:false,target:['safari17','chrome112'],assetsInlineLimit:0,
      rolldownOptions:{input:join(root,'lib/localNarration.worker.ts'),output:{
        codeSplitting:false,entryFileNames:'speech/voice-[hash].js',assetFileNames:'speech/[name]-[hash][extname]',
      }},reportCompressedSize:false},
  });
  const emitted=await readdir(join(out,'speech'));
  const entry=emitted.find(p=>/^voice-[\w-]+\.js$/.test(p));
  if(!entry||emitted.length!==3)throw Error('Unexpected voice files');
  for(const file of emitted)if(file!==entry&&!pins.delete(sha(await readFile(join(out,'speech',file))))){
    throw Error('Wrong rehearsal runtime');
  }
  if(pins.size)throw Error('Missing rehearsal runtime');
  const credit=['eSpeak NG 1.0.2 · GPL-3.0-or-later · Ian Armour',
    'https://github.com/ianmarmour/espeak-ng.js','https://github.com/espeak-ng/espeak-ng',
    await readFile(join(dir,'LICENSE'),'utf8')].join('\n');
  await writeFile(join(out,'speech','LICENSE.txt'),credit);
  return 'speech/'+entry;
}

const policy=[
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'", "connect-src 'self' blob:", "img-src 'self' blob: data:",
  "media-src blob: data:", "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');
const types={
  '.js':'text/javascript', '.css':'text/css', '.txt':'text/plain', '.webmanifest':'application/manifest+json',
  '.html':'text/html', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.png':'image/png', '.bin':'application/octet-stream',
  '.wasm':'application/wasm',
};
async function release(out){
  const files=[],kit={};
  for(const path of (await readdir(out,{recursive:true})).sort()){
    const item=join(out,path);
    const stat=await lstat(item);
    if(stat.isDirectory())continue;
    const type=types[extname(path)];
    if(!stat.isFile()||!type||!stat.size||stat.size>25*1024*1024||!/^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(path)){
      throw Error('Unexpected static file '+path);
    }
    const data=await readFile(item);
    const media=/^sample\/(film|project)-[0-9]+\.bin$/.test(path);
    const story=path==='sample/episode-0.bin'||path==='sample/episode-1.bin';
    const speech=path.startsWith('speech/')&&path!=='speech/LICENSE.txt';
    files.push({path,bytes:stat.size,type,sha:sha(data),media,...(speech?{speech:true}:{}),...(story?{story:true}:{})});
    // Install from the build, never cache the authenticated gateway's HTML.
    // Include the complete small editor and cover, no movie/project bytes.
    if(!media&&!speech&&!story)kit[path]=gzipSync(data,{level:9}).toString('base64');
  }
  const worker=await readFile(join(source,'offline.js'),'utf8');
  const id=sha(JSON.stringify({files,worker,policy,kit}));
  const program='const RELEASE='+JSON.stringify({id,policy,files})+';\nconst KIT='+JSON.stringify(kit)+';\n'+worker;
  if(Buffer.byteLength(program)>4*1024*1024)throw Error('Unexpected offline program size');
  await writeFile(join(out,'offline.js'),program);
  await writeFile(join(out,'_headers'),[
    '/*','  Content-Security-Policy: '+policy,'  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff','  X-Frame-Options: DENY','  Cache-Control: private, no-store',
    '  X-Robots-Tag: noindex, nofollow','  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()','',
  ].join('\n'));
  return {id,entries:files.length,storyBytes:files.filter(file=>file.story).reduce((total,row)=>total+row.bytes,0),
    voiceBytes:files.filter(file=>file.speech).reduce((total,row)=>total+row.bytes,0),offlineBytes:files.filter(file=>!file.media&&!file.speech&&!file.story).reduce((total,row)=>total+row.bytes,0),
    optionalBytes:files.filter(file=>file.media).reduce((total,row)=>total+row.bytes,0),
    largest:Math.max(Buffer.byteLength(program),...files.map(row=>row.bytes))};
}

async function metadata(out,appleOnly){
  const icons=['zero-icon.svg','apple-touch-icon.png'];
  for(const icon of icons)await copyFile(join(root,'public/icons',icon),join(out,icon));
  // The preexisting owner-only preview disables manifests. Keep its CSP
  // intact and use Apple's home-screen metadata and explicit index URL.
  if(appleOnly){
    const index=join(out,'index.html');
    const page=(await readFile(index,'utf8')).replace(/\s*<link rel="manifest"[^>]+>/,'');
    await writeFile(index,page);
  }else await writeFile(join(out,'manifest.webmanifest'),JSON.stringify({
    id:'./',name:'ZERO Filmstudio',short_name:'ZERO Film',lang:'de',display:'standalone',
    start_url:'./',scope:'./',background_color:'#090b10',theme_color:'#090b10',
    icons:[{src:'./zero-icon.svg',type:'image/svg+xml',sizes:'any'},
      {src:'./apple-touch-icon.png',type:'image/png',sizes:'180x180'}],
  },null,2));
  const notices=[];
  for(const pkg of ['react','react-dom','scheduler','lucide-react','tailwindcss','mediabunny','@mediabunny/aac-encoder']){
    const dir=join(root,'node_modules',pkg);
    const {version}=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
    notices.push(pkg+' '+version+'\nhttps://www.npmjs.com/package/'+pkg+'/v/'+version,await readFile(join(dir,'LICENSE'),'utf8'));
    if(pkg==='@mediabunny/aac-encoder'){
      for(const path of ['README.md','licenses/ffmpeg/LICENSE.md','licenses/ffmpeg/COPYING.LGPLv2.1']){
        notices.push(await readFile(join(dir,path),'utf8'));
      }
    }
  }
  await writeFile(join(out,'licenses.txt'),notices.join('\n\n'));
}

export async function buildLocalFilm(destination,sampleDir,appleOnly=false,dialogueDir,withSpeech=false,storyPath,continuationPath){
  if(continuationPath&&!storyPath)throw Error('Missing episode one');
  if(withSpeech&&!appleOnly)throw Error('Use the private Apple build for the rehearsal voice');
  const dest=resolve(destination);
  if(await lstat(dest).catch(error=>{if(error.code!=='ENOENT')throw error;}))throw Error('Choose a new output directory');
  const out=await mkdtemp(join(dirname(dest),'.'+basename(dest)+'-'));
  try{
    const example=sampleDir?await addExample(out,resolve(sampleDir)):null;
    const voices=dialogueDir?await dialogueTakes(resolve(dialogueDir)):null;
    const episodeFile=storyPath?await episode(out,resolve(storyPath),0):null;
    const sequel=continuationPath?await episode(out,resolve(continuationPath),1):null;
    const voicePath=withSpeech?await rehearsalVoice(out):null;
    await build({
      root:source,base:'./',publicDir:false,configFile:false,envDir:false,mode:'local-film',
      plugins:[react(),tailwind()],logLevel:'error',
      define:{__ZERO_FILM_EXAMPLE__:JSON.stringify(example),__ZERO_DIALOGUE_TAKES__:JSON.stringify(voices),__ZERO_REHEARSAL_VOICE__:JSON.stringify(voicePath),
        __ZERO_DIALOGUE_EPISODE__:JSON.stringify(episodeFile),__ZERO_DIALOGUE_SEQUEL__:JSON.stringify(sequel)},
      build:{outDir:out,emptyOutDir:false,sourcemap:false,rolldownOptions:{output:{codeSplitting:false}},target:['safari17','chrome112'],reportCompressedSize:false},
    });
    await metadata(out,appleOnly);
    const report=await release(out);
    await rename(out,dest);
    return report;
  }finally{await rm(out,{recursive:true,force:true});}
}

// Keep the device library and service worker at one permanent path. The
// temporary root redirect can later be replaced by the full studio. Never
// fall through to an HTML shell on API, login or unrelated media requests.
// The build has no credentials, deployment or server-side script.
export async function buildCloudflareFilm(destination){
  const dest=resolve(destination);
  if(await lstat(dest).catch(error=>{if(error.code!=='ENOENT')throw error;}))throw Error('Choose a new output directory');
  const out=await mkdtemp(join(dirname(dest),'.'+basename(dest)+'-'));
  try{
    const film=join(out,'film');
    const report=await buildLocalFilm(film);
    if(report.optionalBytes||report.storyBytes||report.voiceBytes)throw Error('Unexpected media');
    await rename(join(film,'_headers'),join(out,'_headers'));
    await writeFile(join(out,'_redirects'),'/ /film/ 302\n');
    const manifest={},contentTypes={};
    for(const path of (await readdir(film,{recursive:true})).sort()){
      if(path==='assets')continue;
      if(!/^(?:index\.html|offline\.js|manifest\.webmanifest|apple-touch-icon\.png|zero-icon\.svg|licenses\.txt|assets\/(?:index|expose)-[\w-]+\.(?:js|css))$/.test(path)){
        throw Error('Unexpected file in static editor');
      }
      const file=join(film,path);
      if(!(await lstat(file)).isFile())throw Error('Unexpected file type');
      const bytes=await readFile(file);
      const suffix=extname(path);
      const url='/film/'+path;
      // Cloudflare direct uploads accept a 32-character hexadecimal ID.
      // Identity for the offline cache still uses the full SHA-256 digest.
      const hash=sha(bytes.toString('base64')+suffix.slice(1)).slice(0,32);
      manifest[url]={hash,size:bytes.length};
      contentTypes[url]=types[suffix];
    }
    if(!manifest['/film/index.html']||!manifest['/film/offline.js']||Object.keys(manifest).length!==report.entries+1){
      throw Error('Incomplete static editor');
    }
    await rename(out,dest);
    // Metadata belongs to the publisher, never to the served files.
    return {...report,manifest,contentTypes,config:{html_handling:'auto-trailing-slash',not_found_handling:'none',run_worker_first:false}};
  }finally{await rm(out,{recursive:true,force:true});}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2);
  if(args.includes('--cloudflare')){
    if(args.length!==2||args[0]!=='--cloudflare'||!args[1]||args[1].startsWith('--'))throw Error('Use buildLocalFilm.mjs --cloudflare <new-output>');
    console.log(JSON.stringify(await buildCloudflareFilm(args[1])));
  }else{
    const appleOnly=args[0]==='--apple-preview';
    if(appleOnly)args.shift();
    const speech=args[0]==='--sprechprobe';
    if(speech)args.shift();
    const [out,sample,voices,story,sequel,...extra]=args;
    if(!out||extra.length)throw Error('Use buildLocalFilm.mjs [--apple-preview [--sprechprobe]] <new-output> [verified-Nao-folder] [verified-dialogue-folder] [verified-Nachtpost-file] [verified-sequel-file]');
    console.log(JSON.stringify(await buildLocalFilm(out,sample,appleOnly,voices,speech,story,sequel)));
  }
}
