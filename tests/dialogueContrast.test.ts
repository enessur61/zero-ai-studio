import assert from 'node:assert/strict';
import {test} from 'node:test';
import {castAudioDigest} from '../lib/castTimeline.mjs';
import {audioBufferToWavBytes} from '../lib/localAudioSynth.ts';
import {LOCAL_ROLE_MODEL,localRoleLabel} from '../src/zero/memory/localCast.ts';
import {confirmedLocalLine} from '../src/zero/studio/speechClock.ts';
import {activityWindows,contrastFrames,compareContrast,lipWidthCue,sampleContrasts,type ContrastPoint} from '../src/zero/studio/dialogueContrast.ts';
import type {LipMeasurement} from '../src/zero/studio/dialoguePixels.ts';
import type {ProjectAsset} from '../src/types/zero.ts';

const turn={speakerId:'ida',text:'Licht!',audioAssetId:'recording'};
const signal=new AbortController().signal;
const voice=Float32Array.from({length:22050},(_,i)=>i>=20000?0:.15*Math.sin(i*i/200000));
async function recording(samples=voice){
  const bytes=audioBufferToWavBytes({numberOfChannels:1,sampleRate:22050,length:samples.length,getChannelData:()=>samples});
  const url='data:audio/wav;base64,'+Buffer.from(bytes).toString('base64');
  return {id:turn.audioAssetId,url,type:'audio',voiceLabel:localRoleLabel(turn,'f3'),
    sourceText:turn.text,modelId:LOCAL_ROLE_MODEL,audioDigest:await castAudioDigest(url)} as ProjectAsset;
}
test('a change of voice, digest, text, waveform or offset invalidates even a plausible activity match',async()=>{
  const take=await recording();
  const pcm=Float32Array.from({length:50000},(_,i)=>i>=4000&&i<44000?voice[(i-4000)>>1]:0);
  const testLine=(a:ProjectAsset,v='f3',s=4000)=>confirmedLocalLine(turn,v,[a],pcm,44100,s,s+40000,signal);
  assert.equal(await testLine(take),true);
  assert.equal(await testLine(take,'f1'),false);
  assert.equal(await testLine(take,'thorsten'),false);
  assert.equal(await testLine(take,'f3',4400),false);
  assert.equal(await testLine({...take,sourceText:'Falscher Satz'}),false);
  assert.equal(await testLine({...take,audioDigest:'0'.repeat(64)}),false);
  assert.equal(await testLine(await recording(voice.map(x=>-x))),false);
  assert.equal(await testLine(await recording(voice.map((x,i)=>i>21000?.1:x))),false);
  const malformed='data:audio/wav;base64,'+Buffer.alloc(500).toString('base64');
  assert.equal(await testLine({...take,url:malformed,audioDigest:await castAudioDigest(malformed)}),false);
  const ac=new AbortController();ac.abort();
  await assert.rejects(confirmedLocalLine(turn,'f3',[take],pcm,44100,4000,44000,ac.signal),{name:'AbortError'});
});

function line(rate:number) {
  // 3 strong frames, then 3 frames of silence inside the line.
  return Float32Array.from({length:rate},(_,i)=>{
    const f=Math.floor(24*i/rate);
    const amp=f<3||f>=20||f>=11&&f<14?0:f>=5&&f<8?.23:.07;
    return amp*Math.sin(2*Math.PI*180*i/rate);
  });
}
test('compare one sustained peak and internal silence to the delivered film at the same clock',()=>{
  const raw=line(24000),audio=new Float32Array(2*8000+500);audio.set(line(8000),8160);
  const scan=(mix=raw,sound=audio,lag=20)=>activityWindows(mix,24000,0,24000,sound,1,lag);
  const peak={local:6,kind:'peak'};
  assert.deepEqual(scan(),[peak,{local:12,kind:'pause'}]);
  assert.deepEqual(scan(raw,new Float32Array(audio.length)),[]);
  assert.deepEqual(scan(raw,audio,42),[]);
  assert.deepEqual(scan(raw,audio,NaN),[]);
  assert.deepEqual(scan(raw,audio.subarray(0,9000)),[]);
  assert.deepEqual(scan(raw.slice().fill(NaN,100,101)),[]);
  assert.deepEqual(scan(raw.slice().fill(.15)),[]);
  assert.deepEqual(scan(raw,audio.map((x,i)=>i>=12160&&i<12493?Math.sin(i)*.08:x)),[peak]);
  assert.deepEqual(scan(raw.slice().fill(.05,11000,12000)),[peak]);
  assert.deepEqual(scan(raw.map((x,i)=>i===15600?1:x)),[peak,{local:12,kind:'pause'}]);
  assert.deepEqual(activityWindows(raw,24000,10000,24000,audio,1,20),[]);
});
const point:ContrastPoint={line:1,scene:1,frame:72,kind:'peak',wide:false};
const lip=(shape:LipMeasurement['shape'],width=38):LipMeasurement=>({shape,width,depth:5,x:170,y:241});
test('a missing picture, an unresolved width or a wide shot never proves speech contrast',()=>{
  const each=(kind:ContrastPoint['kind'],samples:(LipMeasurement|undefined)[],wide=false)=>
    compareContrast({...point,kind,wide},new Map(samples.map((t,i)=>[i+(kind==='peak'?71:72),t])));
  const a=lip('open'),b=lip('sealed');
  assert.deepEqual(contrastFrames(point),[71,72,73]);
  assert.deepEqual(contrastFrames({...point,kind:'pause'}),[72]);
  assert.equal(each('peak',[a,b,b]),'match');
  assert.equal(each('peak',[a,a,a],true),'unclear');
  assert.equal(each('peak',[b,b,b]),'different');
  assert.equal(each('peak',[b,b,undefined]),'unclear');
  assert.equal(each('pause',[b]),'match');
  assert.equal(each('pause',[a]),'different');
  assert.equal(each('pause',[]),'unclear');
  assert.equal(each('pause',[b],true),'unclear');
  for(const w of [0,16,29,39,53,45.8,NaN])for(const kind of ['round','spread'] as const){
    assert.equal(each(kind,[lip('open',w)]),'unclear');
  }
  for(const w of [17,22,28,40,44,52]){
    assert.equal(each('round',[lip('open',w)]),w<=28?'match':'different');
    assert.equal(each('spread',[lip('unclear',w)]),w>=40?'match':'different');
  }
});
test('viseme group and level are required independently of aperture and sampling stays bounded',()=>{
  assert.equal(lipWidthCue(3,.01),'spread');
  assert.equal(lipWidthCue(5,.01),'round');
  assert.equal(lipWidthCue(6,.01),'round');
  for(const v of [0,1,2,4,7,8,NaN])assert.equal(lipWidthCue(v,.01),undefined);
  for(const n of [0,.001,NaN,Infinity])assert.equal(lipWidthCue(3,n),undefined);
  const group=['peak','pause','spread','round'] as const;
  const inputs=Array.from({length:520},(_,i)=>({...point,frame:10+i*4,kind:group[i%4]}));
  const result=sampleContrasts(inputs);
  assert.equal(result.length,60);
  assert.equal(result.flatMap(contrastFrames).length,84);
  assert.ok(result.every((r,i)=>!i||result[i-1].frame<r.frame));
  assert.deepEqual(sampleContrasts(inputs),result);
  assert.deepEqual(sampleContrasts(inputs.slice(0,8)),inputs.slice(0,8));
});
