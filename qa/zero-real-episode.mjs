import { chromium } from 'playwright';
import { readFile, writeFile, mkdir, readdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { withCpuMp4Export, cpuMp4Available } from '../server/cpuMp4Export.ts';

const dir='/tmp/zero-episode-checkpoint';
await mkdir(dir,{recursive:true});
const base='http://127.0.0.1:4179';
const episodeId='zero-die-nachricht-80-v2';
const shots=[
  {id:'s01',durationSec:2.5,speaker:'elena',voice:'Vivian',text:'Wer ist da? Ich habe die Nachricht gesehen.',location:'Wohnung',cast:['elena'],sound:'Regen; bei 4s Klopfen',prompt:'A woman quietly speaks the supplied German dialogue, subtle natural facial movement, steady close-up, preserve the reference identity and lighting.'},
  {id:'s02',durationSec:10,speaker:'narrator',voice:'Ryan',text:'Die Nachricht kam von ihrer eigenen Nummer. Hinter der Tür hörte Elena ein Geräusch, das sie niemals vergessen würde.',location:'Wohnung',cast:[],sound:'Regen; bei 7s Handy vibriert',prompt:'Cinematic close shot of a glowing smartphone in a dark rainy apartment, slowly tilt toward the shadow under the door, suspenseful blue grey lighting, no readable text.'},
  {id:'s03',durationSec:10,speaker:'elias',voice:'Ryan',text:'Elena, hör mir zu. Öffne auf keinen Fall die Tür. Du weißt nicht, wer gerade im Treppenhaus steht.',location:'Flur',cast:['elias'],sound:'Wind; bei 8s Schritte',prompt:'A young man with short dark hair wearing a black hoodie speaks urgently into a smartphone in a dim apartment corridor, cinematic medium close-up, subtle realistic movement, consistent black hoodie.'},
  {id:'s04',durationSec:10,speaker:'elena',voice:'Vivian',text:'Elias? Du warst doch gestern bei mir. Warum steht in der Nachricht, dass ich dich getötet habe?',location:'Wohnung',cast:['elena'],sound:'Regen; bei 9s Klopfen',prompt:'The reference woman anxiously speaks into her phone, eyes dart toward a door, restrained realistic facial movement, cinematic blue grey night lighting.'},
  {id:'s05',durationSec:10,speaker:'narrator',voice:'Ryan',text:'Die Stimme am anderen Ende verstummte. Ein Schlüssel drehte sich langsam im Schloss, obwohl niemand einen Schlüssel haben sollte.',location:'Wohnung',cast:[],sound:'Regen; bei 5s Türklinke',prompt:'Extreme cinematic close-up of a metal door handle slowly turning in a dark apartment, light from the hallway creeps across the floor, no people, realistic suspense.'},
  {id:'s06',durationSec:10,speaker:'elias',voice:'Ryan',text:'Ich bin nicht im Flur. Wenn du meine Stimme vor deiner Tür hörst, dann antworte nicht. Versprich es mir.',location:'Flur',cast:['elias'],sound:'Wind; bei 8s Schritte',prompt:'The same young man with short dark hair and black hoodie urgently whispers into a smartphone, tense gaze, steady cinematic close-up, dim cold corridor lighting.'},
  {id:'s07',durationSec:10,speaker:'elena',voice:'Vivian',text:'Ich höre dich. Aber jetzt höre ich deine Stimme auch hinter der Tür. Elias, was ist gestern passiert?',location:'Wohnung',cast:['elena'],sound:'Regen; bei 7s Klopfen',prompt:'The reference woman steps away from a closed door while speaking into her phone, fear in her face, natural subtle motion, cinematic dark blue apartment.'},
  {id:'s08',durationSec:10,speaker:'narrator',voice:'Ryan',text:'Sie sah auf die Uhr. Zwei Uhr vierzehn. Die Tür öffnete sich einen Spalt. Auf dem Display erschien eine zweite Nachricht.',location:'Wohnung',cast:[],sound:'Regen; bei 7s Türklinke; bei 9s Handy vibriert',prompt:'A dark apartment door opens a crack; a phone lights up in the foreground, creeping shadow, restrained suspenseful cinematic movement, no people, no readable text.'},
  {id:'s09',durationSec:7.5,speaker:'elena',voice:'Vivian',text:'Das kann nicht sein. Nichts ist zufällig.',location:'Wohnung',cast:['elena'],sound:'Regen',prompt:'The same reference woman freezes, whispers with a terrified expression, cinematic close-up, slow push-in, blue grey light, fade to darkness.'},
];
if(shots.reduce((n,s)=>n+s.durationSec,0)!==80)throw Error('Episode timeline mismatch');
const planHash=createHash('sha256').update(JSON.stringify(shots)).digest('hex');
const statePath=dir+'/manifest.json';
let state;
try{state=JSON.parse(await readFile(statePath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;state={episodeId,planHash,shots:{}};}
const migrateSeed=state.episodeId==='zero-die-nachricht-80-v1'&&state.planHash==='fe30c9c191ef16f3bf3f1b946822a367881405ad3793c8eb1bacb96b69fd59af'&&Object.keys(state.shots).length===1&&state.shots.s01?.voice?.sha256==='e3c8da1808d8be5d9b640fdf2a2f8fb225239b55333a5f769fbafa9da04ccedb'&&state.shots.s01?.mix?.sha256==='388ad5f0cc00c5f1f8329c358aa04f1a38edbb942322e7dd0a332fce29a2ac6a'&&!state.shots.s01.clip&&!state.shots.s01.raw;
if(!migrateSeed&&(state.episodeId!==episodeId||state.planHash!==planHash))throw Error('Checkpoint does not match exact episode');
async function persist(){await writeFile(statePath+'.tmp',JSON.stringify(state,null,2));await rename(statePath+'.tmp',statePath);}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const validName=/^(?:s0[1-9]-(?:voice|mix)\.wav|s0[1-9]-(?:clip|raw)\.mp4|episode\.mp4)$/;
async function save(name,bytes){if(!validName.test(name)||bytes.length===0||bytes.length>220*1024*1024)throw Error('Invalid media checkpoint');const p=dir+'/'+name;await writeFile(p+'.tmp',bytes);await rename(p+'.tmp',p);return {name,bytes:bytes.length,sha256:digest(bytes)};}
async function load(entry){if(!entry||!validName.test(entry.name))throw Error('Invalid checkpoint entry');const bytes=await readFile(dir+'/'+entry.name);if(bytes.length!==entry.bytes||digest(bytes)!==entry.sha256)throw Error('Checkpoint integrity mismatch');return bytes;}
for(const [id,entry] of Object.entries(state.shots)){if(!shots.some(s=>s.id===id))throw Error('Unknown shot in checkpoint');for(const kind of ['voice','mix','raw','clip'])if(entry[kind])await load(entry[kind]);}
if(migrateSeed){
  const original=await readFile('/tmp/zero-seed-original.mp4');
  if(digest(original)!=='858d9b8a9351e48b42485b399e03738af0ef023d845e86f631b1ec0a7d829570')throw Error('Original LTX seed integrity mismatch');
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,duration','-of','json','/tmp/zero-seed-original.mp4'],{encoding:'utf8'}));
  const video=probe.streams.find(s=>s.codec_type==='video');
  if(video?.codec_name!=='h264'||Number(video.duration)<2.5)throw Error('Original LTX does not cover the revised cut');
  execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-i','/tmp/zero-seed-original.mp4','-map','0:v:0','-f','null','-']);
  state.shots.s01.clip=await save('s01-clip.mp4',original);
  state.episodeId=episodeId;state.planHash=planHash;
  await persist(); console.log('REUSED_REAL_LTX_CLIP s01 duration=2.5; timeline remains 80s');
}
if(!state.shots.s01?.voice){
  const voice=await readFile('/tmp/zero-seed-voice.wav');
  state.shots.s01={...state.shots.s01,voice:await save('s01-voice.wav',voice)};
  await persist(); console.log('REUSED_REAL_QWEN_VOICE s01');
}
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true});
  await page.route(base+'/zero-episode',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><button id="activate">Start episode</button>'}));
  await page.route(base+'/qa-media/*',async route=>{
    const name=new URL(route.request().url()).pathname.split('/').at(-1);
    if(!validName.test(name)){await route.abort();return;}
    const bytes=await readFile(dir+'/'+name);
    await route.fulfill({body:bytes,contentType:name.endsWith('.wav')?'audio/wav':'video/mp4'});
  });
  await page.route(base+'/api/video/export/cpu/status',async route=>route.fulfill({json:{available:await cpuMp4Available()}}));
  await page.route(base+'/api/video/export/cpu',async route=>{
    try{const req=route.request(),bytes=req.postDataBuffer(),h=req.headers();
      if(!bytes)throw Error('Empty WebM');
      const output=await withCpuMp4Export(Readable.from([bytes]),Number(h['x-zero-duration']),h['x-zero-audio']==='1',AbortSignal.timeout(180000),async p=>readFile(p));
      await route.fulfill({body:output,contentType:'video/mp4',headers:{'Content-Length':String(output.length)}});
    }catch(e){console.log('CPU_EXPORT_FAILED',e.message);await route.fulfill({status:500,body:'CPU conversion failed'});}
  });
  await page.exposeFunction('zeroCheckpoint',async(id,kind,encoded)=>{
    if(!shots.some(s=>s.id===id)||!['voice','mix','raw','clip'].includes(kind)||typeof encoded!=='string'||encoded.length>28*1024*1024)throw Error('Invalid checkpoint request');
    const bytes=Buffer.from(encoded,'base64');
    const name=id+'-'+kind+(['clip','raw'].includes(kind)?'.mp4':'.wav');
    if(state.shots[id]?.[kind])throw Error('Never overwrite confirmed media');
    const stored=await save(name,bytes);
    state.shots[id]={...state.shots[id],[kind]:stored};
    await persist(); console.log('CHECKPOINT_SAVED',id,kind,stored.bytes);
    return stored;
  });
  page.on('console',m=>{if(m.text().startsWith('ZERO_EPISODE_'))console.log(m.text());});
  await page.goto(base+'/zero-episode');
  await page.evaluate(async()=>{
    const video=document.createElement('video');
    if(!video.canPlayType('video/mp4; codecs="avc1.42E01E"')||!video.canPlayType('audio/mp4; codecs="mp4a.40.2"'))throw Error('Browser lacks media codecs; no inference');
    document.querySelector('#activate').addEventListener('click',()=>{window.zeroCtx=new AudioContext();window.zeroCtx.resume();},{once:true});
  });
  if(!await cpuMp4Available())throw Error('CPU fallback unavailable; no inference');
  await page.click('#activate');
  let generated=0;
  let blocked=null;
  for(const shot of shots){
    if(state.shots[shot.id]?.clip)continue;
    if(generated>=2)break;
    try{
      const result=await page.evaluate(async({shot,entry})=>{
        const {generateQwenGermanTake}=await import('/lib/zeroGpuVoice.ts');
        const {generateZeroGpuVideo,checkZeroGpuAvailability}=await import('/lib/zeroGpuVideo.ts');
        const {renderFilmCast,audioFileDataUrl}=await import('/lib/filmCastAudio.ts');
        const {decodeAudioFromUrl}=await import('/lib/localVideoCompositor.ts');
        const {buildAudioDrivenSceneWav}=await import('/lib/audioDrivenScene.ts');
        const {measureGeneratedClip,assertClipCoversScene}=await import('/lib/fullSceneClips.ts');
        const {sceneCharacterSeed}=await import('/lib/zeroGpuContracts.ts');
        const {fitDecodedVoiceTiming,assertCompleteVoiceTiming,hasUsableVoiceSignal}=await import('/lib/videoAudioMix.ts');
        const ctx=window.zeroCtx;
        const model=shot.speaker==='elena'?'ltx25audio':'ltx23';
        if(!entry?.raw) await checkZeroGpuAvailability(model);
        const asData=async blob=>audioFileDataUrl(blob);
        const persist=async(kind,blob)=>window.zeroCheckpoint(shot.id,kind,(await asData(blob)).split(',')[1]);
        let voice=entry?.voice;
        if(!voice){const wav=await generateQwenGermanTake(shot.text,shot.voice);voice=await persist('voice',wav);}
        let mix=entry?.mix;
        if(!mix){
          const audioDataUrl=await asData(await (await fetch('/qa-media/'+voice.name)).blob());
          const mixed=await renderFilmCast([{speakerId:shot.speaker,text:shot.text,audioAssetId:'take'}],[{id:'take',type:'audio',url:audioDataUrl}],ctx,(url,signal)=>decodeAudioFromUrl(ctx,url,signal),async()=>{throw Error('Unexpected unarchived voice');},id=>id);
          const blob=await (await fetch(mixed.audioDataUrl)).blob();
          mix=await persist('mix',blob);
        }
        const decoded=await decodeAudioFromUrl(ctx,'/qa-media/'+mix.name);
        const fit=fitDecodedVoiceTiming(decoded,shot.durationSec,0,shot.durationSec);
        if(!hasUsableVoiceSignal(decoded,fit))throw Error('Silent speech');
        assertCompleteVoiceTiming(fit,true,shot.id);
        const seed=sceneCharacterSeed(shot.cast,shot.id);
        let clip;
        if(entry?.raw){
          clip=await (await fetch('/qa-media/'+entry.raw.name)).blob();
          console.log('ZERO_EPISODE_REUSED_RAW '+shot.id);
        }else if(model==='ltx25audio'){
          const image=await (await fetch('/assets/images/char_elena_vance_1794745336698.jpg')).blob();
          const audio=await buildAudioDrivenSceneWav(ctx,decoded,shot.durationSec,shot.durationSec);
          clip=await generateZeroGpuVideo({model,prompt:shot.prompt,image,audio,seed});
        }else clip=await generateZeroGpuVideo({model,prompt:shot.prompt,durationSec:shot.durationSec,seed});
        if(!entry?.raw) await persist('raw',clip);
        const duration=await measureGeneratedClip(clip);
        assertClipCoversScene(duration,{id:shot.id,title:shot.id,durationSec:shot.durationSec});
        await persist('clip',clip);
        return {durationSec:duration,model};
      },{shot,entry:state.shots[shot.id]});
      generated++;console.log('REAL_EPISODE_SHOT_OK',shot.id,JSON.stringify(result));
    }catch(e){blocked=e.message.slice(0,1000);console.log('REAL_EPISODE_PAUSED',shot.id,blocked);break;}
  }
  const done=shots.filter(s=>state.shots[s.id]?.clip);
  const completedSec=done.reduce((sum,s)=>sum+s.durationSec,0);
  console.log('REAL_EPISODE_PROGRESS',JSON.stringify({shots:done.length,totalShots:shots.length,completedSec,targetSec:80,newClips:generated,blocked}));
  if(done.length!==shots.length){await persist();process.exitCode=blocked?1:0;}
  else {
    const result=await page.evaluate(async({shots,entries})=>{
      const {renderTimelineVideo}=await import('/lib/localVideoCompositor.ts');
      const {audioFileDataUrl}=await import('/lib/filmCastAudio.ts');
      const scenes=[];
      const urls=[];
      try{
        for(const [i,s] of shots.entries()){
          const e=entries[s.id];
          const clip=URL.createObjectURL(await (await fetch('/qa-media/'+e.clip.name)).blob());urls.push(clip);
          const audio=await audioFileDataUrl(await (await fetch('/qa-media/'+e.mix.name)).blob());
          scenes.push({id:s.id,index:i+1,title:s.id,location:s.location,timeOfDay:'Nacht',durationSec:s.durationSec,cameraMovement:'Statisch',characterIds:s.cast,narrationText:s.speaker==='narrator'?s.text:'',dialogueText:s.speaker==='narrator'?'':s.text,subtitleText:s.text,speechTurns:[{speakerId:s.speaker,text:s.text}],soundCue:s.sound,imagePrompt:'',videoPrompt:s.prompt,status:'Szenenbereit',videoUrl:clip,audioDataUrl:audio});
        }
        const result=await renderTimelineVideo({scenes,aspectRatio:'9:16',burnSubtitles:true,includeSceneVoiceovers:true,requireSceneVoiceovers:true,requireFullSceneClips:true,preserveSceneTiming:true,requireMp4:true,allowOwnServerCpuMp4:true,audioContext:window.zeroCtx,onProgress:(p)=>{if(p%10===0)console.log('ZERO_EPISODE_RENDER '+p);}});
        if(!result.blob||!result.fullSceneClipsUsed||!result.videoDecodeVerified||!result.audioTrackMetadataVerified||!result.hasAudioTrack||Math.abs(result.durationSec-80)>.042)throw Error('Incomplete final film');
        const link=document.createElement('a');link.id='download';link.href=result.videoUrl;link.download='episode.mp4';link.textContent='Download';document.body.append(link);
        return {durationSec:result.durationSec,bytes:result.sizeBytes,verified:result.videoDecodeVerified,audioPlaybackVerified:result.audioPlaybackVerified};
      }finally{urls.forEach(URL.revokeObjectURL);}
    },{shots,entries:state.shots});
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
    await download.saveAs(dir+'/episode.mp4');
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height:format=duration','-of','json',dir+'/episode.mp4'],{encoding:'utf8'}));
    if(probe.streams.find(s=>s.codec_type==='video')?.codec_name!=='h264'||probe.streams.find(s=>s.codec_type==='audio')?.codec_name!=='aac'||Math.abs(Number(probe.format.duration)-80)>.25)throw Error('Invalid final MP4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-i',dir+'/episode.mp4','-map','0:v:0','-map','0:a:0','-f','null','-'],{timeout:120000});
    console.log('REAL_EPISODE_80_MP4_FULL_DECODE_OK',JSON.stringify({result,probe}));
  }
}finally{await browser.close();}
