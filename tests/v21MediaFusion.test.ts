import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expIn, expOut, expInOut } from '../src/zero/vendor/d3-ease/exp.mjs';
import { CAMERA_RHYTHMS, compileSceneCameraRhythm } from '../lib/sceneCameraRhythm.ts';
import { cinematicCamera } from '../lib/cinematicMotion.ts';
import { applyImageExportLook, planImageExport, type ImageExportOptions } from '../lib/localImageExport.ts';
import { defaultStudioAudioEdit, renderStudioAudioEdit, readStudioPcmWav, type StudioPcmAudio } from '../lib/localAudioEditor.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { parseLocalStudioCommand } from '../src/zero/intelligence/localStudioCommand.ts';
import { executeLocalStudioCommand } from '../src/zero/studio/localStudioAssistant.ts';
import { compileProjectMontage, defaultMontageDraft, type MontageProject } from '../src/zero/studio/projectMontage.ts';

const sourceRate = 48000;
const tone = (hz: number, amp = .3, rate = sourceRate, seconds = 1): Float32Array =>
  Float32Array.from({ length: Math.floor(rate * seconds) }, (_, i) => amp * Math.sin(i * 2 * Math.PI * hz / rate));
const pcm = (channels: Float32Array[], rate = sourceRate): StudioPcmAudio => ({ sampleRate: rate, channels, frames: channels[0].length });
const rms = (channel: Float32Array) => Math.sqrt(channel.reduce((sum, v) => sum + v*v, 0) / channel.length);
const wav = (source: StudioPcmAudio) => audioBufferToWavBlob({ length: source.frames, numberOfChannels: source.channels.length, sampleRate: source.sampleRate, getChannelData: ch => source.channels[ch] });

test('original D3 exponential functions preserve endpoints; montage camera stays monotone and bounded', () => {
  for (const f of [expIn, expOut, expInOut]) { assert.ok(Math.abs(f(0)) < 1e-14); assert.ok(Math.abs(f(1)-1)<1e-14); }
  const scene = { imageUrl: 'still', videoPrompt: 'Kamerarhythmus: dramatisch.' };
  const pace = compileSceneCameraRhythm(scene)!;
  assert.equal(pace(0),0); assert.equal(pace(1),1); assert.ok(pace(.25)<.2); assert.ok(pace(.75)>.8);
  let previous = 0;
  for(let i=0;i<=1000;i++) { const p=pace(i/1000); assert.ok(p>=previous && p<=1); previous=p; }
  assert.deepEqual(cinematicCamera('Schwenk Rechts',pace(0)),cinematicCamera('Schwenk Rechts',0));
  assert.deepEqual(cinematicCamera('Schwenk Rechts',pace(1)),cinematicCamera('Schwenk Rechts',1));
  assert.notDeepEqual(cinematicCamera('Schwenk Rechts',pace(.25)),cinematicCamera('Schwenk Rechts',.25));
  assert.equal(compileSceneCameraRhythm(scene,true),undefined);
  assert.equal(compileSceneCameraRhythm({...scene,videoUrl:'clip'}),undefined);
  assert.equal(compileSceneCameraRhythm({...scene,videoPrompt:'Kamerarhythmus: dramatisch. Kamerarhythmus: montage.'}),undefined);
});

test('montage compiler exposes only fixed camera profiles without changing source assets, durations or SRT', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=';
  const project = { id:'p',version:1,updatedAt:'2026-12-10',assets:[{id:'a',title:'Still',type:'image',url:png}] } as MontageProject;
  const before = JSON.stringify(project);
  const draft = { ...defaultMontageDraft(project), shots:[{assetId:'a',durationSec:4,camera:'Schwenk Rechts' as const,caption:'Test'}] };
  const original = compileProjectMontage(project,draft);
  for (const rhythm of CAMERA_RHYTHMS) {
    const plan = compileProjectMontage(project,{...draft,shots:[{...draft.shots[0],rhythm}]});
    assert.equal(plan.durationSec,4); assert.equal(plan.subtitleSrt,original.subtitleSrt);
    assert.equal(plan.scenes[0].imageUrl,png);
    assert.equal(Boolean(compileSceneCameraRhythm(plan.scenes[0])),rhythm!=='standard');
  }
  assert.throws(()=>compileProjectMontage(project,{...draft,shots:[{...draft.shots[0],rhythm:'arbitrary' as never}]}),/Kamerarhythmus/);
  assert.equal(compileProjectMontage(project,{...draft,shots:[{...draft.shots[0],camera:'Statisch',rhythm:'dramatisch'}]}).scenes[0].videoPrompt,'');
  assert.equal(JSON.stringify(project),before);
});

test('HyperFrames curves generate monotone distinct looks and preserve transparent RGB and alpha', () => {
  const source = Uint8ClampedArray.from({length:256*4},(_,i)=>i%4===3 ? 255 : Math.floor(i/4));
  const unchanged = source.slice(); applyImageExportLook(unchanged,'original'); assert.deepEqual(unchanged,source);
  const soft=source.slice(),contrast=source.slice(); applyImageExportLook(soft,'soft'); applyImageExportLook(contrast,'contrast');
  assert.ok(soft[51*4]>51 && soft[204*4]<204); assert.ok(contrast[51*4]<51 && contrast[204*4]>204);
  for(const a of [soft,contrast]) { assert.equal(a[0],0); assert.equal(a[255*4],255); for(let i=1;i<256;i++){assert.ok(a[i*4]>=a[(i-1)*4]); assert.equal(a[i*4+3],255);} }
  const alpha=new Uint8ClampedArray([40,40,40,0,50,100,200,127]); applyImageExportLook(alpha,'contrast');
  assert.deepEqual(Array.from(alpha.slice(0,4)),[40,40,40,0]); assert.equal(alpha[7],127); assert.notEqual(alpha[4],50);
  assert.throws(()=>applyImageExportLook(new Uint8ClampedArray(3),'soft'),/Farbkurve/);
  const opts: ImageExportOptions={ratio:'16:9',maxEdge:1920,horizontal:.5,vertical:.5,mime:'image/png'};
  assert.deepEqual(planImageExport(1920,1080,{...opts,look:'contrast'}),planImageExport(1920,1080,opts));
  assert.throws(()=>planImageExport(1920,1080,{...opts,look:'invalid' as never}),/Bildexport/);
});

test('band-limited 48 kHz to 16 kHz conversion preserves low-frequency signal, stereo, duration and source', async () => {
  const source=pcm([tone(440,.3),tone(440,.6)]); const before=source.channels.map(c=>c.slice());
  const out=await renderStudioAudioEdit(source,{...defaultStudioAudioEdit(source),exportRate:16000});
  const decoded=await readStudioPcmWav(out.blob);
  assert.equal(decoded.sampleRate,16000); assert.equal(decoded.frames,16000); assert.equal(decoded.channels.length,2);
  assert.ok(Math.abs(rms(decoded.channels[0])-.3/Math.sqrt(2))<.003);
  assert.ok(Math.abs(rms(decoded.channels[1])/rms(decoded.channels[0])-2)<.002);
  assert.equal(out.stats.durationSec,1); assert.deepEqual(source.channels,before);
  // 12 kHz must not fold into the 16 kHz output as a large 4 kHz artifact.
  const mixed=tone(440,.3);const high=tone(12000,.3);for(let i=0;i<mixed.length;i++)mixed[i]+=high[i];
  const filtered=await readStudioPcmWav((await renderStudioAudioEdit(pcm([mixed]),{...defaultStudioAudioEdit(pcm([mixed])),exportRate:16000})).blob);
  let sin=0,cos=0; const c=filtered.channels[0];for(let i=200;i<c.length-200;i++){sin+=c[i]*Math.sin(i*2*Math.PI*4000/16000);cos+=c[i]*Math.cos(i*2*Math.PI*4000/16000);}
  assert.ok(2*Math.hypot(sin,cos)/(c.length-400)<.015);
});

test('48 kHz conversion after a mono cut, fades and gain limit yields verified WAV with no clipped samples', async () => {
  const input=pcm([tone(220,.9,16000,1),tone(440,.8,16000,1)],16000);
  const result=await renderStudioAudioEdit(input,{...defaultStudioAudioEdit(input),startSec:.125,endSec:.875,fadeInSec:.1,fadeOutSec:.1,gainDb:12,mono:true,exportRate:48000});
  const out=await readStudioPcmWav(result.blob); assert.equal(out.frames,36000); assert.equal(out.sampleRate,48000); assert.equal(out.channels.length,1);
  assert.equal(out.channels[0][0],0); assert.equal(out.channels[0].at(-1),0);
  assert.ok(result.gainLimited); assert.ok(result.stats.peak<=10**(-1/20)+1/32768);
  assert.equal(result.stats.clippedSamples,0); assert.equal(result.stats.durationSec,.75);
  await assert.rejects(renderStudioAudioEdit(input,{...defaultStudioAudioEdit(input),exportRate:96000 as never}),/Ungültige Audio/);
  const controller=new AbortController(); const pending=renderStudioAudioEdit(input,{...defaultStudioAudioEdit(input),exportRate:48000},controller.signal); controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
});

test('local assistant only admits fixed explicit rate and look options and exports actual converted WAV', async () => {
  assert.deepEqual(parseLocalStudioCommand('Audio: normalisieren mono 48000'),{kind:'audio',mono:true,exportRate:48000});
  assert.deepEqual(parseLocalStudioCommand('Bild: alle png rechts weich'),{kind:'image',ratios:['16:9','9:16','1:1'],mime:'image/png',horizontal:1,look:'soft'});
  for(const command of ['Audio: normalisieren 96000','Audio: normalisieren 48000 und dann cloud','Bild: alle png rainbow','Bild: alle png kontrast extra']) assert.throws(()=>parseLocalStudioCommand(command),/nicht unterstützt/);
  const input=wav(pcm([tone(440,.3,16000,1)],16000)); const before=await input.arrayBuffer();
  const output=await executeLocalStudioCommand('Audio: normalisieren mono 48000',{sources:[],audio:input});
  const decoded=await readStudioPcmWav(output.files[0].blob); assert.equal(decoded.frames,48000); assert.equal(decoded.sampleRate,48000);
  assert.match(output.summary,/48000 Hz/); assert.deepEqual(await input.arrayBuffer(),before);
});
