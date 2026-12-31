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
    files.push({path,bytes:stat.size,type,sha:sha(data),media});
    // Install from the build, never cache the authenticated gateway's HTML.
    // Include the complete small editor and cover, no movie/project bytes.
    if(!media)kit[path]=gzipSync(data,{level:9}).toString('base64');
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
  return {id,entries:files.length,offlineBytes:files.filter(file=>!file.media).reduce((total,row)=>total+row.bytes,0),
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

export async function buildLocalFilm(destination,sampleDir,appleOnly=false){
  const dest=resolve(destination);
  if(await lstat(dest).catch(error=>{if(error.code!=='ENOENT')throw error;}))throw Error('Choose a new output directory');
  const out=await mkdtemp(join(dirname(dest),'.'+basename(dest)+'-'));
  try{
    const example=sampleDir?await addExample(out,resolve(sampleDir)):null;
    await build({
      root:source,base:'./',publicDir:false,configFile:false,envDir:false,mode:'local-film',
      plugins:[react(),tailwind()],logLevel:'error',
      define:{__ZERO_FILM_EXAMPLE__:JSON.stringify(example)},
      build:{outDir:out,emptyOutDir:false,sourcemap:false,rolldownOptions:{output:{codeSplitting:false}},target:['safari17','chrome112'],reportCompressedSize:false},
    });
    await metadata(out,appleOnly);
    const report=await release(out);
    await rename(out,dest);
    return report;
  }finally{await rm(out,{recursive:true,force:true});}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2);
  const appleOnly=args[0]==='--apple-preview';
  const [out,sample,...extra]=appleOnly?args.slice(1):args;
  if(!out||extra.length)throw Error('Use buildLocalFilm.mjs [--apple-preview] <new-output> [verified-Nao-folder]');
  console.log(JSON.stringify(await buildLocalFilm(out,sample,appleOnly)));
}
