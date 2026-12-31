import {test} from 'node:test';
import {MAX_VIDEO_EXPORT_BYTES} from '../lib/videoValidation.ts';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cutList,inspectCutClip,makeCelCut,verifyCut,type CutClip} from '../src/zero/studio/celCut.ts';
import {rate,trackPlacement,audioEnergyMatches,voiceForCut,remainingLead,recordingCheck} from '../src/zero/studio/celCutAudio.ts';
import {maxCues,overlaySounds,readSounds,renderSound,sounds,soundTimeline,voicePriority,type SoundCue} from '../src/zero/studio/celFoley.ts';
import {planCutFiles,readCutFiles} from '../src/zero/studio/celCutProject.ts';

const one:CutClip={file:new File(['test'],'01.mp4'),width:1280,height:720,frames:240,setup:'A'};
const testSignal=new AbortController().signal;
test('eight cuts and 120 slots accumulate integer frames even with nonintegral seconds',()=>{
  const ready=cutList(Array(8).fill(one));
  assert.equal(ready.seconds,80);
  assert.deepEqual(ready.starts,[0,240,480,720,960,1200,1440,1680]);
  assert.equal(cutList(Array(120).fill(one)).seconds,1200);
  assert.deepEqual(cutList([1,17,5,45].map(frames=>({...one,frames}))).starts,[0,1,18,23]);
  for(const rows of [[],Array(121).fill(one),[{...one,frames:241}],[{...one,frames:0}],[{...one,frames:1.6}]])assert.throws(()=>cutList(rows));
});
test('refuse incompatible decoder descriptions, orientation and oversize cuts',()=>{
  for(const change of [{width:720,height:1280},{height:1080},{setup:'B'},{setup:''}]){
    assert.throws(()=>cutList([one,{...one,...change}]),/H.264/);
  }
  const big={...one,file:{size:10_000_000} as File};
  assert.equal(cutList([big,big]).bytes,20_000_000);
  assert.equal(cutList([big,big,big]).bytes,30_000_000);
  const ceiling={...one,file:{size:MAX_VIDEO_EXPORT_BYTES} as File};
  assert.equal(cutList([ceiling]).bytes,MAX_VIDEO_EXPORT_BYTES);
  assert.throws(()=>cutList([ceiling,one]),/220 MiB/);
  assert.equal(cutList([big,one]).bytes,10_000_004);
});
test('one continuous take starts exactly at its cut and is never silently clipped',()=>{
  assert.deepEqual(trackPlacement(1920,1200,82000),{offset:2_400_000,total:3_840_000});
  assert.deepEqual(trackPlacement(25,1,48_000),{offset:2_000,total:50_000});
  for(const args of [[25,1,48001],[25,25,100],[25,-1,100],[0,0,500],[2881,0,1],[25,NaN,1],[25,0,0],[25,0.5,50]]){
    assert.throws(()=>trackPlacement(args[0],args[1],args[2]));
  }
});
test('AAC leading samples are removed once for full, primed and already trimmed decoders',()=>{
  assert.equal(remainingLead(-1024,56,57344,56148),1024);
  assert.equal(remainingLead(-1024,56,56320,56148),0);
  assert.equal(remainingLead(-2112,60,60416,59000),1088);
  assert.equal(remainingLead(-2112,60,59392,59000),64);
  assert.equal(remainingLead(0,12,12288,12288),0);
  for(const a of [[-1024,56,56147,56148],[-1024,56,55296,54000],[0,56,56320,56230],[-1024,56,57344,49000],[1,56,57344,57000]]){
    assert.throws(()=>remainingLead(a[0],a[1],a[2],a[3]));
  }
});
test('match actual AAC waveforms in both decoder modes and reject a different or shifted take even with identical power',()=>{
  function buffer(data:Float32Array){
    return {getChannelData:()=>data,numberOfChannels:2,sampleRate:48000,length:data.length} as AudioBuffer;
  }
  const raw=Float32Array.from({length:3072},(_,i)=>((i*179+53)%347)/347-.5);
  for(const trimmed of [false,true]){
    const trial=(input:Float32Array)=>{
      const check=recordingCheck(buffer(raw),-1024,4);
      if(!trimmed)check.add(-1024,buffer(new Float32Array(1024)));
      for(let i=0;i<3;i++)check.add((trimmed?i-1:i)*1024,buffer(input.subarray(i*1024,(i+1)*1024)));
      check.finish();
    };
    trial(raw);
    assert.throws(()=>trial(raw.map(v=>-v)),/Tonprüfung/);
    assert.throws(()=>trial(raw.map((_,i)=>raw[(i+1024)%raw.length])),/Tonprüfung/);
  }
});
test('the AAC comparison rejects silence, gross level errors and misplaced energy',()=>{
  const voice=Float64Array.of(0,0,80,10,0,0,0,0,0,0);
  assert.ok(audioEnergyMatches(voice,voice));
  assert.ok(audioEnergyMatches(voice,Float64Array.of(0,0,0,71,12,0,0,0,0,0)));
  for(const wrong of [new Float64Array(10),Float64Array.of(1),voice.map(n=>n*.1),voice.map(n=>n*4),voice.map(()=>NaN),voice.slice().reverse()]){
    assert.equal(audioEnergyMatches(voice,wrong),false);
  }
});
test('cancellation wins before any audio, video, storage or codec work',async()=>{
  const signal=AbortSignal.abort();
  for(const job of [inspectCutClip(one.file,signal),makeCelCut([one],undefined,signal,assert.fail),voiceForCut(one.file,240,0,signal),verifyCut(one.file,[one],undefined,signal,assert.fail)]){
    await assert.rejects(job,{name:'AbortError'});
  }
  await assert.rejects(inspectCutClip(one.file,testSignal));
  await assert.rejects(voiceForCut(one.file,240,0,testSignal),/WAV/);
});

function fixture(colour:string,rate='24',audio=false){
  const dir=mkdtempSync(join(tmpdir(),'zero-cut-'));
  const dest=join(dir,'shot.mp4');
  try{
    execFileSync('ffmpeg',['-hide_banner','-v','error','-f','lavfi','-i','color='+colour+':size=1280x720:rate='+rate,
      ...(audio?['-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-c:a','aac']:['-an']),
      '-t','0.5','-threads','1','-c:v','libx264','-preset','ultrafast','-profile:v','baseline','-pix_fmt','yuv420p','-movflags','+faststart',dest],{timeout:15000});
    return new File([new Uint8Array(readFileSync(dest))],'shot.mp4',{type:'video/mp4'});
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test('real AVC inputs are checked before use, even a same-length frame substitution blocks release',async()=>{
  const red=await inspectCutClip(fixture('red'),testSignal);
  const blue=await inspectCutClip(fixture('blue'),testSignal);
  assert.equal(red.frames,12);assert.equal(cutList([red,blue]).frames,24);
  await assert.rejects(inspectCutClip(fixture('red','25'),testSignal),/24 Bildern/);
  await assert.rejects(inspectCutClip(fixture('red','24',true),testSignal),/bereits Ton/);
  await assert.rejects(verifyCut(blue.file,[red],undefined,testSignal,()=>{}),/unverändert/);
  await assert.rejects(voiceForCut(red.file,120,0,testSignal),/WAV/);
});

test('portable cuts bind order and original bytes, replaying duplicates as independent edits',async()=>{
  const first=await inspectCutClip(fixture('red'),testSignal);
  const second=await inspectCutClip(fixture('blue'),testSignal);
  const plan=await planCutFiles([second,first,second],undefined,testSignal);
  const files=[new File([plan.blob],plan.name)];
  assert.match(plan.name,/\.zero$/);
  const restored=await readCutFiles(files,testSignal);
  assert.equal(restored.clips.length,3);assert.equal(restored.voice,undefined);
  assert.notEqual(restored.clips[0],restored.clips[2]);
  for(const [i,entry] of [second,first,second].entries()){
    assert.deepEqual(await restored.clips[i].file.arrayBuffer(),await entry.file.arrayBuffer());
  }
  const withVoice=await planCutFiles([second,first,second],{file:first.file,at:0},testSignal);
  const moved=await planCutFiles([second,first,second],{file:first.file,at:2},testSignal);
  assert.notEqual(plan.id,withVoice.id);assert.notEqual(moved.id,withVoice.id);
  await assert.rejects(readCutFiles([new File([withVoice.blob],withVoice.name)],testSignal),/WAV/);
  const bytes=new Uint8Array(await plan.blob.arrayBuffer());
  for(const offset of [2,35,71,82,bytes.length-17]){
    const damaged=bytes.slice();damaged[offset]^=1;
    await assert.rejects(readCutFiles([new File([damaged],plan.name)],testSignal),/beschädigt/);
  }
  for(const data of [[bytes.subarray(0,bytes.length-2)],[bytes,'junk']]){
    await assert.rejects(readCutFiles([new File(data,plan.name)],testSignal),/beschädigt/);
  }
  await assert.rejects(readCutFiles([...files,...files],testSignal),/beschädigt/);
  await assert.rejects(readCutFiles(files,AbortSignal.abort()),{name:'AbortError'});
});

test('one project can exceed 20 MB and old split JSON sets still verify in either order',async()=>{
  // An actual AVC movie with a large legal "free" box spans two parts.
  const padding=new Uint8Array(21_000_001);
  new DataView(padding.buffer).setUint32(0,padding.length);
  padding.set([102,114,101,101],4);
  const huge=await inspectCutClip(new File([fixture('purple'),padding],'one.mp4',{type:'video/mp4'}),testSignal);
  const plan=await planCutFiles([huge],undefined,testSignal);
  assert.ok(plan.blob.size>20_000_000&&plan.blob.size<huge.file.size+2048);
  const archive=new File([plan.blob],plan.name);
  const restored=await readCutFiles([archive],testSignal);
  assert.equal(restored.clips[0].file.size,huge.file.size);
  assert.equal((await planCutFiles(restored.clips,undefined,testSignal)).id,plan.id);
  // Rebuild an old split transport with its original payload and manifest ID.
  const legacy=archive.slice('ZERO1\n'.length+64);
  const parts:File[]=[];
  for(let index=0;index<2;index++){
    const slice=legacy.slice(index*12_000_000,(index+1)*12_000_000);
    const data=Buffer.from(await slice.arrayBuffer()).toString('base64');
    parts.push(new File([JSON.stringify({id:plan.id,version:plan.version,count:2,index,data})],index+'.json'));
  }
  await assert.rejects(readCutFiles([parts[1]],testSignal),/beschädigt/);
  await assert.rejects(readCutFiles([parts[1],parts[1]],testSignal),/beschädigt/);
  const item=JSON.parse(await parts[1].text());
  const wrong=new File([JSON.stringify({...item,id:'5'.repeat(64)})],'wrong.json');
  await assert.rejects(readCutFiles([parts[0],wrong],testSignal),/beschädigt/);
  const recovered=await readCutFiles(parts.reverse(),testSignal);
  assert.equal(recovered.clips.length,1);
  assert.equal(recovered.clips[0].frames,12);
  assert.equal(recovered.clips[0].file.size,huge.file.size);
  assert.equal((await planCutFiles(recovered.clips,undefined,testSignal)).id,plan.id);
  // An intact list cannot make invalid source media admissible.
  const invalid=await planCutFiles([one],undefined,testSignal);
  await assert.rejects(readCutFiles([new File([invalid.blob],invalid.name)],testSignal),/MP4/);
});


const foley:SoundCue={kind:'step',frame:3,pan:0,level:65};
function stereo(frames:number){
  const length=frames*2000;
  const pcm=[new Float32Array(length),new Float32Array(length)];
  return {length,pcm,numberOfChannels:2,sampleRate:48000,getChannelData:(n:number)=>pcm[n]};
}
test('all sound presets produce bounded finite independent mono samples up to the exact clip boundary',()=>{
  for(const kind of Object.keys(sounds) as SoundCue['kind'][]){
    const c={...foley,kind};
    const a=renderSound(c,15),b=renderSound({...c,level:32,pan:39},15);
    assert.deepEqual(a.samples,b.samples);
    assert.ok(a.samples.length<=24000&&a.samples.length>500);
    assert.ok(a.samples.every(v=>Number.isFinite(v)&&Math.abs(v*a.left)<=.76));
    assert.ok(a.samples.some(v=>Math.abs(v*a.left)>.2));
    assert.equal(a.samples[0]===0&&a.samples.at(-1)===0,true);
    const tail=renderSound(c,4);
    assert.equal(tail.samples.length,2000);
    assert.ok(tail.samples.slice(0,1000).some(v=>Math.abs(v*tail.left)>.001));
    assert.equal(tail.samples.at(-1)===0,true);
  }
});
test('reject unknown or overloaded effects and never start a mix on a cancelled request',async()=>{
  for(const patch of [{kind:'toString'},{kind:'other'},{kind:''},{level:0},{pan:101},{pan:-101},{pan:1.75},{level:Infinity},{level:101},{frame:-1},{frame:240},{frame:1.25}]){
    assert.throws(()=>readSounds([{...foley,...patch}],240),/Geräusch/);
  }
  assert.throws(()=>readSounds(new Array(2),240));
  assert.throws(()=>readSounds([null],240));
  assert.throws(()=>readSounds([foley,{...foley,level:42}],240),/schon/);
  assert.throws(()=>readSounds(Array.from({length:maxCues+1},(_,frame)=>({...foley,frame})),240));
  assert.throws(()=>soundTimeline(Array(13).fill({frames:240,sounds:[foley]})),/120/);
  assert.throws(()=>soundTimeline(Array(120).fill({frames:12,sounds:[0,1,2,3].map(frame=>({...foley,frame}))})),/Zu viele/);
  assert.throws(()=>soundTimeline(Array(12).fill({frames:240,sounds:Array.from({length:10},(_,frame)=>({...foley,kind:'rain',frame}))})),/Zu viele/);
  const buffer=stereo(22),controller=new AbortController();
  const work=overlaySounds(buffer,[{frames:22,sounds:[{...foley,kind:'water',frame:0},{...foley,kind:'wind',frame:0},{...foley,pan:-85}]}],false,controller.signal);
  controller.abort();
  await assert.rejects(work,{name:'AbortError'});
  await assert.rejects(overlaySounds(stereo(12),[{frames:22,sounds:[foley]}],false,testSignal),/Geräusch/);
});
test('sound offsets follow edits, stop at shot boundaries, preserve spatial direction and separate speech',async()=>{
  const quiet={frames:6},loud={frames:6,sounds:[{...foley,pan:-100}]};
  const shots=[quiet,loud,quiet,loud];
  const events=soundTimeline(shots);
  assert.deepEqual(events.map(x=>x.offset),[9*2000,21*2000]);
  assert.equal(soundTimeline([loud,quiet])[0].offset,6000);
  const mix=stereo(24);
  await overlaySounds(mix,shots,false,testSignal);
  const [a,b]=mix.pcm;
  assert.ok(a.subarray(0,18000).every(v=>!v)&&a.subarray(24000,42000).every(v=>!v));
  assert.deepEqual(a.slice(18000,24000),a.slice(42000));
  assert.ok(a.slice(18000,20040).some(v=>Math.abs(v)>.2)&&b.every(v=>!v));
  const take=stereo(24);
  for(const channel of take.pcm)channel.fill(.067);
  await overlaySounds(take,shots,true,testSignal);
  for(let i=0;i<take.length;i++){
    assert.ok(Math.abs(take.pcm[0][i]-.067-.32*a[i])<.00001);
    assert.equal(take.pcm[1][i],Math.fround(.067));
  }
  for(const size of [1,3,7,23]){
    const partial=stereo(size);
    for(const channel of partial.pcm)channel.fill(.067);
    assert.ok(voicePriority(partial.pcm[0],partial.pcm[1]).every(n=>n===1));
  }
  const impact=stereo(6);
  impact.pcm.forEach(v=>v.fill(.84));
  await overlaySounds(impact,[{frames:6,sounds:[{...foley,level:100},{...foley,level:100,kind:'land'}]}],true,testSignal);
  const peak=Math.max(...impact.pcm[0].map(Math.abs));
  assert.ok(peak>.879&&peak<.881);
});
test('the same picture can carry distinct lines and subtitle-only projects keep the exact order',async()=>{
  const clip=await inspectCutClip(fixture('red'),testSignal);
  const a={...clip,line:{role:'A',text:'Erster Satz.',offset:0}};
  const b={...clip,line:{role:'B',text:'Noch einmal?',offset:0},sounds:[foley]};
  const plan=await planCutFiles([a,b,a,clip],undefined,testSignal);
  assert.equal(plan.version,'ZERO-Cut-3');
  const opened=await readCutFiles([new File([plan.blob],plan.name)],testSignal);
  assert.deepEqual(opened.clips.map(c=>c.line),[a.line,b.line,a.line,undefined]);
  assert.equal((await planCutFiles(opened.clips,undefined,testSignal)).id,plan.id);
  assert.notEqual((await planCutFiles([b,a,a,clip],undefined,testSignal)).id,plan.id);
  assert.ok(plan.blob.size<clip.file.size*2);
  const mixed={...a,line:{...a.line,file:new File([new Uint8Array(150)],'voice.wav')}};
  await assert.rejects(planCutFiles([mixed],{file:mixed.line.file,at:0},testSignal),/durchgehende/);
  const staged=await planCutFiles([mixed],undefined,testSignal);
  const bytes=new Uint8Array(await staged.blob.arrayBuffer());
  bytes[bytes.length-1]^=1;
  await assert.rejects(readCutFiles([new File([bytes],staged.name)],testSignal),/beschädigt/);
});

test('sound archives bind timing to each occurrence of a clip, preserve v1 and reject wrong envelopes',async()=>{
  const clip=await inspectCutClip(fixture('red'),testSignal);
  const changed={...clip,sounds:[foley]};
  const plan=await planCutFiles([clip,changed,clip],undefined,testSignal);
  assert.equal(plan.version,'ZERO-Cut-2');
  const muted=await planCutFiles([clip,clip,clip],undefined,testSignal);
  assert.equal(muted.version,'ZERO-Cut-1');
  for(const patch of [{frame:2},{level:70},{pan:-16},{kind:'land' as const}]){
    const other=await planCutFiles([clip,{...clip,sounds:[{...foley,...patch}]},clip],undefined,testSignal);
    assert.notEqual(other.id,plan.id);
  }
  assert.equal((await planCutFiles([clip,{...clip,sounds:[]},clip],undefined,testSignal)).id,muted.id);
  assert.notEqual((await planCutFiles([clip,clip,changed],undefined,testSignal)).id,plan.id);
  const read=await readCutFiles([new File([plan.blob],plan.name)],testSignal);
  assert.deepEqual(read.clips.map(c=>c.sounds),[undefined,[foley],undefined]);
  assert.equal((await planCutFiles(read.clips,undefined,testSignal)).id,plan.id);
  assert.equal(cutList(read.clips).effects,1);
  const raw=Buffer.from(await plan.blob.arrayBuffer());
  const position=raw.indexOf('ZERO-Cut-2');
  assert.ok(position>0);raw[position+9]=49;
  await assert.rejects(readCutFiles([new File([raw],plan.name)],testSignal),/beschädigt/);
  const legacy={version:'ZERO-Cut-1',id:plan.id,index:0,count:1,
    data:Buffer.from(await plan.blob.slice('ZERO1\n'.length+64).arrayBuffer()).toString('base64')};
  await assert.rejects(readCutFiles([new File([JSON.stringify(legacy)],'x.json')],testSignal),/beschädigt/);
  await assert.rejects(planCutFiles([{...clip,sounds:[{...foley,frame:clip.frames}]}],undefined,testSignal),/Geräusch/);
  const fake={...clip,frames:240,sounds:[{...foley,frame:140}]};
  const invalid=await planCutFiles([fake],undefined,testSignal);
  await assert.rejects(readCutFiles([new File([invalid.blob],invalid.name)],testSignal),/Geräusch/);
});

test('short dialogue keeps effects out of the first syllable and returns to a full bed after the release',async()=>{
  const pcm=stereo(36);
  for(const a of pcm.pcm)a.fill(.055,rate*.4,rate*.7);
  const normal=voicePriority(pcm.pcm[0],pcm.pcm[1]);
  const dialog=voicePriority(pcm.pcm[0],pcm.pcm[1],true);
  assert.equal(normal[35],0);
  assert.ok(dialog[35]>.25&&dialog[39]>.8);
  assert.ok(dialog[84]>normal[84]+.25);
  assert.equal(dialog[119],0);
  const scene={frames:36,sounds:[{kind:'wind' as const,frame:0,pan:0,level:65}]};
  const take=stereo(36);
  for(const a of take.pcm)a.fill(.055,rate*.4,rate*.7);
  await overlaySounds(take,[{...scene,line:{file:new File([],'speech.wav')}}],true,testSignal);
  await overlaySounds(pcm,[scene],true,testSignal);
  let a=0,b=0;
  for(let i=rate*.41;i<rate*.69;i++){
    a+=Math.abs(take.pcm[0][i]-.055);
    b+=Math.abs(pcm.pcm[0][i]-.055);
  }
  assert.ok(b>0&&a>.499*b&&a<.501*b);
  assert.deepEqual(take.pcm[1].slice(rate*1.25),pcm.pcm[1].slice(rate*1.25));
});
