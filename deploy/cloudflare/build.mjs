import { build } from 'esbuild';
import { readFile, mkdir, lstat, writeFile } from 'node:fs/promises';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here,'../..');
const output = process.argv[2] && resolve(process.argv[2]);
if (!output || output.startsWith(root+'/') || output === root) throw Error('Use an empty private output directory outside the web root.');
await mkdir(output,{ mode:0o700 });
const banner = "import{createRequire as _cr}from'node:module';import{fileURLToPath as _file}from'node:url';import{dirname as _dir}from'node:path';const require=_cr(import.meta.url);const __filename=_file(import.meta.url);const __dirname=_dir(__filename);";
const options = { bundle:true, format:'esm', minify:true, legalComments:'inline', charset:'utf8' };
await build({
  ...options, platform:'node', target:'node24', banner:{js:banner},
  entryPoints:[resolve(here,'neon.mjs')], outfile:resolve(output,'index.mjs'),
  external:['pg-native','vite'],
  plugins:[{
    name:'embed-reviewed-migrations',
    setup(builder) {
      builder.onLoad({filter:/[/\\]schemaMigrations\.ts$/},async args => {
        let contents = await readFile(args.path,'utf8');
        const pattern = /readFileSync\(\s*new URL\('\.\.\/db\/migrations\/([\w-]+\.sql)', import\.meta\.url\),\s*'utf8',\s*\)/g;
        const matches = [...contents.matchAll(pattern)];
        if (matches.length !== 9) throw Error('Review Neon migration sources before shipping.');
        for (const [statement,name] of matches) {
          const sql = await readFile(resolve(root,'db/migrations',basename(name)),'utf8');
          contents = contents.replace(statement,()=>JSON.stringify(sql));
        }
        if (/readFileSync\(/.test(contents)) throw Error('Migration was not embedded');
        return {contents,loader:'ts'};
      });
    },
  }],
});
// Include real, reproducible code for signed in-app ZIP exports. Never include
// a working directory, untracked data, credentials, CI or provider settings.
const files = execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const top = /^(App\.tsx|server\.ts|start-server\.ts|dev-server\.ts|package(-lock)?\.json|index\.(css|html)|main\.tsx|tsconfig\.json|vite\.config\.ts|\.nvmrc|README\.md|metadata\.json|initial-snapshot\.json)$/;
const folder = /^(components|db|deploy\/cloudflare|docs\/licenses|ios|lib|public|server|src|tools|tests|types|gpu-worker|piper-worker)\//;
const inventory = Object.create(null);
await mkdir(resolve(output,'blobs'),{mode:0o700});
for (const name of files.filter(n=>top.test(n)||folder.test(n))) {
  if (/(^|\/)\.|\.(key|pem|token|env|zip|age|pfx|secret|log)$/i.test(name) && name!=='.nvmrc') continue;
  const source = resolve(root,name);
  const dest = resolve(output,'studio',name);
  if (!(await lstat(source)).isFile() || !dest.startsWith(output+'/studio/')) throw Error('Unexpected release entry');
  const data = await readFile(source);
  if (/AGE-SECRET-KEY-1[A-Z0-9]{40}|-----BEGIN (?:OPENSSH |RSA )?PRIVATE KEY-----|github_pat_[A-Za-z0-9_]{40,}/.test(data.toString('utf8'))) throw Error('Private release entry');
  if (!/^[\w.\/-]+$/.test(name) || name.split('/').includes('..') || data.length > 2097152) throw Error('Unsupported entry '+name);
  const packed = deflateRawSync(data,{level:9});
  const digest = createHash('sha256').update(packed).digest('hex');
  inventory[name]={digest,size:data.length};
  await writeFile(resolve(output,'blobs',digest),packed,{mode:0o600});
  if (name.startsWith('ios/ZeroCoreML/')) {
    await mkdir(dirname(dest),{recursive:true,mode:0o700});
    await writeFile(dest,data,{flag:'wx',mode:0o600});
  }
}
await writeFile(resolve(output,'release.json'),JSON.stringify(inventory),{mode:0o600});
execFileSync('zip',['-X','-q','-9','-r','function.zip','index.mjs','release.json','studio'],{cwd:output});
if (process.argv[3] !== '--node-only') {
  await build({...options,platform:'browser',target:'es2022',
    entryPoints:[resolve(here,'worker.mjs')],outfile:resolve(output,'worker.js')});
}
