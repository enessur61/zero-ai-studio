// Offline recovery/export of the exact archived 80-second episode. No provider,
// model download, project mutation, or replacement of a missing scene.
import { readFile, lstat, writeFile, mkdtemp, rm, link } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const EPISODE = 'zero-die-nachricht-80-v2';
const PLAN_HASH = '231dd9b54676309c2dcd1c891c273af77563dfc10c93b10f052bc21311b0eebd';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MiB = 1024 * 1024;
const fps = 24;
const [source, output, mode, ...extra] = process.argv.slice(2);
if (!source || !output || extra.length || (mode !== undefined && mode !== '--prefix') || !output.endsWith('.mp4')) {
  throw Error('Usage: node qa/zero-episode-assemble.mjs CHECKPOINT_DIR NEW_OUTPUT.mp4 [--prefix]');
}
const target = resolve(output), dir = resolve(source);
try { await lstat(target); throw Error('Output already exists; no overwrite.'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const shots = JSON.parse(await readFile(new URL('./zero-episode-plan.json', import.meta.url), 'utf8'));
if (sha(JSON.stringify(shots)) !== PLAN_HASH || shots.reduce((n, s) => n + s.durationSec, 0) !== 80) throw Error('Exact episode plan mismatch');
async function bounded(name, max) {
  const path = join(dir, name), stat = await lstat(path);
  if (!stat.isFile() || stat.size <= 0 || stat.size > max) throw Error('Invalid archive file: ' + name);
  const bytes = await readFile(path);
  if (bytes.length !== stat.size) throw Error('Archive file changed: ' + name);
  return bytes;
}
const manifest = JSON.parse(await bounded('manifest.json', 128 * 1024));
if (manifest.episodeId !== EPISODE || manifest.planHash !== PLAN_HASH || !manifest.shots || typeof manifest.shots !== 'object' || Array.isArray(manifest.shots)) throw Error('Checkpoint identity mismatch');
const complete = s => ['voice', 'mix', 'clip'].every(kind => Object.hasOwn(manifest.shots[s.id] ?? {}, kind));
const firstMissing = shots.findIndex(s => !complete(s));
const selected = firstMissing < 0 ? shots : shots.slice(0, firstMissing);
if (firstMissing >= 0 && mode !== '--prefix') throw Error('Incomplete episode: ' + shots.filter(s => !complete(s)).map(s => s.id).join(', ') + '; no output written.');
if (!selected.length) throw Error('No contiguous complete prefix.');
const duration = selected.reduce((n, s) => n + s.durationSec, 0);
const chosen = new Set(selected.map(s => s.id));
const tmp = await mkdtemp(join(dirname(target), '.zero-episode-'));
const ff = (name, args, options = {}) => execFileSync(name, args, { cwd: tmp, timeout: 180000, maxBuffer: 8 * MiB, ...options });
const probe = (name, count = false) => JSON.parse(ff('ffprobe', ['-v', 'error', ...(count ? ['-count_frames'] : []), '-show_streams', '-show_format', '-of', 'json', name], { encoding: 'utf8' }));
const clock = seconds => {
  const ms = Math.round(seconds * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return [h,m,s].map(v=>String(v).padStart(2,'0')).join(':') + ',' + String(ms % 1000).padStart(3,'0');
};
try {
  let total = 0, verified = 0;
  // Verify ALL declared originals. Only selected verified bytes are copied into
  // private staging; ffmpeg never reads from an unverified mutable archive path.
  for (const [id, entry] of Object.entries(manifest.shots)) {
    if (!shots.some(s => s.id === id) || !entry || typeof entry !== 'object' || Array.isArray(entry)) throw Error('Unknown shot');
    for (const [kind, meta] of Object.entries(entry)) {
      if (!['voice', 'mix', 'raw', 'clip'].includes(kind)) throw Error('Unknown media kind');
      const audio = kind === 'voice' || kind === 'mix', name = id + '-' + kind + (audio ? '.wav' : '.mp4');
      if (meta?.name !== name || !Number.isSafeInteger(meta.bytes) || meta.bytes <= 0 || !/^[a-f0-9]{64}$/.test(meta.sha256)) throw Error('Invalid media metadata: ' + name);
      if (total + meta.bytes > 500 * MiB) throw Error('Archive exceeds 500 MiB');
      const bytes = await bounded(name, audio ? 16 * MiB : 100 * MiB);
      if (bytes.length !== meta.bytes || sha(bytes) !== meta.sha256) throw Error('Media integrity mismatch: ' + name);
      total += bytes.length; verified++;
      if (chosen.has(id) && ['clip', 'mix'].includes(kind)) await writeFile(join(tmp, name), bytes, { flag: 'wx' });
    }
  }
  const inputs = [], filters = [], captions = [];
  let start = 0;
  for (const [i, shot] of selected.entries()) {
    const clip = shot.id + '-clip.mp4', mix = shot.id + '-mix.wav';
    const v = probe(clip).streams.find(s => s.codec_type === 'video');
    const a = probe(mix).streams.find(s => s.codec_type === 'audio');
    const videoSec = Number(v?.duration), mixSec = Number(a?.duration);
    if (v?.codec_name !== 'h264' || !Number.isFinite(videoSec) || videoSec + 1e-6 < shot.durationSec) throw Error('Clip does not cover shot: ' + shot.id);
    // Do not speed up, truncate or regenerate speech here. Longer mixes need
    // separate review with the studio's established voice timing logic.
    if (a?.codec_name !== 'pcm_s16le' || !Number.isFinite(mixSec) || mixSec <= 0 || mixSec > shot.durationSec + 1e-6) throw Error('Mix requires timing review: ' + shot.id);
    const pcm = ff('ffmpeg', ['-nostdin','-v','error','-xerror','-i',mix,'-map','0:a:0','-ac','1','-ar','24000','-f','s16le','pipe:1']);
    let active = 0, low = 32767, high = -32768;
    for (let j = 0; j + 1 < pcm.length; j += 2) { const sample = pcm.readInt16LE(j); if (Math.abs(sample) >= 33) { active++; low = Math.min(low, sample); high = Math.max(high, sample); } }
    if (active < 480 || high - low < 66) throw Error('Mix has no usable changing signal: ' + shot.id);
    inputs.push('-i', clip, '-i', mix);
    filters.push(`[${2*i}:v]fps=${fps},scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1,trim=duration=${shot.durationSec},setpts=PTS-STARTPTS[v${i}]`);
    filters.push(`[${2*i+1}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${shot.durationSec},asetpts=PTS-STARTPTS[a${i}]`);
    // Scene-level captions only, not inferred word/phoneme synchronization.
    captions.push(`${i+1}\n${clock(start)} --> ${clock(start+mixSec)}\n${shot.text}\n`);
    start += shot.durationSec;
  }
  await writeFile(join(tmp, 'captions.srt'), captions.join('\n'), { flag: 'wx' });
  filters.push(selected.map((_,i)=>`[v${i}][a${i}]`).join('') + `concat=n=${selected.length}:v=1:a=1[cut][audio]`);
  filters.push("[cut]subtitles=captions.srt:force_style='FontName=DejaVu Sans,FontSize=12,Outline=2,MarginV=24,Alignment=2'[video]");
  ff('ffmpeg', ['-nostdin','-v','error','-xerror','-filter_complex_threads','1',...inputs,'-filter_complex',filters.join(';'),'-map','[video]','-map','[audio]','-c:v','libx264','-threads','2','-preset','fast','-crf','20','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-movflags','+faststart','-n','cut.mp4']);
  const result = probe('cut.mp4', true), v = result.streams.find(s=>s.codec_type==='video'), a = result.streams.find(s=>s.codec_type==='audio');
  if (v?.codec_name !== 'h264' || v.width !== 720 || v.height !== 1280 || Number(v.nb_read_frames) !== duration * fps || a?.codec_name !== 'aac' || a.profile !== 'LC' || !Number.isFinite(Number(a.duration)) || Math.abs(Number(a.duration)-duration) > 1/fps || Math.abs(Number(result.format.duration)-duration) > 1/fps) throw Error('Final MP4 verification failed');
  ff('ffmpeg', ['-nostdin','-v','error','-xerror','-i','cut.mp4','-map','0:v:0','-map','0:a:0','-f','null','-']);
  // Atomic publish to a NEW name only; link fails if another writer won.
  await link(join(tmp, 'cut.mp4'), target);
  console.log(JSON.stringify({episodeId:EPISODE,planHash:PLAN_HASH,mode:duration===80?'complete':'partial-prefix',shots:selected.map(s=>s.id),durationSec:duration,missing:shots.slice(selected.length).map(s=>s.id),verifiedOriginals:verified,frames:Number(v.nb_read_frames),width:v.width,height:v.height,videoCodec:v.codec_name,audioCodec:a.codec_name,audioDurationSec:Number(a.duration),fullDecode:true,sha256:sha(await readFile(target)),limitations:['Scene-level subtitles; no human listening or lip-sync acceptance.','No generation, device playback, or Studio project import.']},null,2));
} finally { await rm(tmp, { recursive:true, force:true }); }
