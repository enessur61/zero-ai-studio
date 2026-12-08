import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('../qa/zero-episode-assemble.mjs', import.meta.url));
const plan = '231dd9b54676309c2dcd1c891c273af77563dfc10c93b10f052bc21311b0eebd';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'zero-assembly-'));
  try { await run(dir); } finally { await rm(dir, {recursive:true,force:true}); }
}
const manifest = shots => ({episodeId:'zero-die-nachricht-80-v2',planHash:plan,shots});
async function saveManifest(dir, data) { await writeFile(join(dir,'manifest.json'), JSON.stringify(data)); }
function reject(dir, output, pattern, prefix=false) {
  const p = spawnSync(process.execPath, [script,dir,output,...(prefix?['--prefix']:[])], {encoding:'utf8',timeout:15000});
  assert.notEqual(p.status,0); assert.match(p.stderr,pattern);
}
test('incomplete exact episode cannot publish a full film and empty prefix is refused', async()=>fixture(async dir=>{
  const out=join(dir,'out.mp4'); await saveManifest(dir,manifest({}));
  reject(dir,out,/Incomplete episode/); reject(dir,out,/No contiguous complete prefix/,true);
  assert.deepEqual(await readdir(dir),['manifest.json']);
}));
test('unrelated checkpoint and existing output are refused without mutation',async()=>fixture(async dir=>{
  const out=join(dir,'out.mp4'); await saveManifest(dir,{...manifest({}),episodeId:'different'});
  reject(dir,out,/Checkpoint identity mismatch/,true);
  await writeFile(out,'existing'); reject(dir,out,/Output already exists/,true);
  assert.equal(await readFile(out,'utf8'),'existing');
}));
test('a corrupted original or symlink blocks the contiguous-prefix export before ffmpeg',async()=>fixture(async dir=>{
  const out=join(dir,'out.mp4'); const bytes=Buffer.from('original');
  const entry=(kind,ext)=>({name:`s01-${kind}.${ext}`,bytes:bytes.length,sha256:sha(bytes)});
  const data=manifest({s01:{voice:entry('voice','wav'),mix:entry('mix','wav'),clip:entry('clip','mp4')}});
  await saveManifest(dir,data);
  await writeFile(join(dir,'s01-voice.wav'),bytes); await writeFile(join(dir,'s01-mix.wav'),bytes);
  await writeFile(join(dir,'s01-clip.mp4'),Buffer.from('corrupt!'));
  reject(dir,out,/Media integrity mismatch: s01-clip.mp4/,true);
  await rm(join(dir,'s01-clip.mp4')); await symlink(join(dir,'s01-mix.wav'),join(dir,'s01-clip.mp4'));
  reject(dir,out,/Invalid archive file: s01-clip.mp4/,true);
  assert.ok(!(await readdir(dir)).some(name=>name.startsWith('.zero-episode-')||name==='out.mp4'));
}));
