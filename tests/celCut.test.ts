import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cutList,inspectCutClip,makeCelCut,verifyCut,type CutClip} from '../src/zero/studio/celCut.ts';
import {trackPlacement,audioEnergyMatches,voiceForCut,remainingLead,recordingCheck} from '../src/zero/studio/celCutAudio.ts';
import {cutFilePart,planCutFiles,readCutFiles} from '../src/zero/studio/celCutProject.ts';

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
  assert.throws(()=>cutList([big,big]),/20 MB/);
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
  assert.equal(plan.count,1);
  const part=await cutFilePart(plan,0,testSignal);
  const files=[new File([part.blob],part.name)];
  const restored=await readCutFiles(files,testSignal);
  assert.equal(restored.clips.length,3);assert.equal(restored.voice,undefined);
  assert.notEqual(restored.clips[0],restored.clips[2]);
  for(const [i,entry] of [second,first,second].entries()){
    assert.deepEqual(await restored.clips[i].file.arrayBuffer(),await entry.file.arrayBuffer());
  }
  const withVoice=await planCutFiles([second,first,second],{file:first.file,at:0},testSignal);
  const moved=await planCutFiles([second,first,second],{file:first.file,at:2},testSignal);
  assert.notEqual(plan.id,withVoice.id);assert.notEqual(moved.id,withVoice.id);
  const wrong=await cutFilePart(withVoice,0,testSignal);
  await assert.rejects(readCutFiles([new File([wrong.blob],wrong.name)],testSignal),/WAV/);
  const saved=JSON.parse(await part.blob.text());
  const bytes=Buffer.from(saved.data,'base64');
  bytes[bytes.length-17]^=1;
  saved.data=bytes.toString('base64');
  await assert.rejects(readCutFiles([new File([JSON.stringify(saved)],part.name)],testSignal),/beschädigt/);
  await assert.rejects(readCutFiles([...files,...files],testSignal),/beschädigt/);
  await assert.rejects(readCutFiles(files,AbortSignal.abort()),{name:'AbortError'});
});

test('cuts over one part stay under the download ceiling and reject missing, repeated and mismatched pieces',async()=>{
  // An actual AVC movie with a large legal "free" box spans two parts.
  const padding=new Uint8Array(12_000_001);
  new DataView(padding.buffer).setUint32(0,padding.length);
  padding.set([102,114,101,101],4);
  const huge=await inspectCutClip(new File([fixture('purple'),padding],'one.mp4',{type:'video/mp4'}),testSignal);
  const plan=await planCutFiles([huge],undefined,testSignal);
  assert.equal(plan.count,2);
  const parts:File[]=[];
  for(let i=0;i<2;i++){
    const part=await cutFilePart(plan,i,testSignal);
    assert.ok(part.blob.size>0&&part.blob.size<20_000_000);
    parts.push(new File([part.blob],part.name));
  }
  await assert.rejects(readCutFiles([parts[1]],testSignal),/beschädigt/);
  await assert.rejects(readCutFiles([parts[1],parts[1]],testSignal),/beschädigt/);
  const item=JSON.parse(await parts[1].text());
  const wrong=new File([JSON.stringify({...item,id:'5'.repeat(64)})],'wrong.json');
  await assert.rejects(readCutFiles([parts[1],wrong],testSignal),/beschädigt/);
  const recovered=await readCutFiles(parts.reverse(),testSignal);
  assert.equal(recovered.clips.length,1);
  assert.equal(recovered.clips[0].frames,12);
  assert.equal(recovered.clips[0].file.size,huge.file.size);
  assert.equal((await planCutFiles(recovered.clips,undefined,testSignal)).id,plan.id);
  // An intact list cannot make invalid source media admissible.
  const invalid=await planCutFiles([one],undefined,testSignal);
  const part=await cutFilePart(invalid,0,testSignal);
  await assert.rejects(readCutFiles([new File([part.blob],part.name)],testSignal),/MP4/);
});
