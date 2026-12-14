import { admitDirectorScore } from '../server/directorScore.ts';
import { planDirectorScore, SCORE_MODEL } from '../src/zero/studio/directorScore.ts';
import { prepareDirectorScore } from '../lib/directorScore.ts';
import { prepareWorkspaceFilmRun, prepareWorkspaceFilmResume } from '../src/zero/workspace/workspaceFilmRun.ts';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangeLocalMusic, planLocalMusic, type LocalMusicStyle } from '../lib/localMusicPlan.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { inspectGeneratedStudioWav } from '../lib/studioWavQuality.ts';

const sampleRate = 24_000;
const frames = 24_000;
const signal = Float32Array.from({ length: frames }, (_, i) => .3 * Math.sin(i * 2 * Math.PI * 220 / sampleRate));
function wav(channels: Float32Array[]) {
  return audioBufferToWavBlob({ length: frames, numberOfChannels: channels.length, sampleRate, getChannelData: ch => channels[ch] });
}

test('German and English prompts produce bounded, editable local music parameters', () => {
  for (const [prompt, expected] of [
    ['Düsterer Thriller mit Spannung', 'suspense'], ['calm ambient pads', 'calm'],
    ['Hoffnungsvoll und fröhlich', 'hopeful'], ['epic battle action', 'action'],
    ['Traurige melancholische Musik', 'sad'], ['Instrumental', 'calm'],
  ] as const) {
    const plan = planLocalMusic(prompt, 20);
    assert.equal(plan.style, expected);
    assert.equal(plan.params.durationSec, 20);
    assert.deepEqual(planLocalMusic(prompt, 20), plan);
  }
  assert.equal(planLocalMusic('Ruhig, 96 BPM', 25).params.bpm, 96);
  assert.equal(planLocalMusic('action 220 BPM', 25).params.bpm, 160);
  assert.equal(planLocalMusic('calm 30 bpm', 25).params.bpm, 55);
});

test('different musical styles produce real different chord sequences', () => {
  const a = planLocalMusic('dark thriller', 20);
  const b = planLocalMusic('hopeful happy', 20);
  const bars = arrangeLocalMusic(a.params, a.style);
  assert.notDeepEqual(bars.map(bar => bar.chordMidi), arrangeLocalMusic(b.params, b.style).map(bar => bar.chordMidi));
  assert.ok(new Set(bars.map(bar => bar.chordMidi.join(','))).size >= 3);
  assert.notDeepEqual(bars[0].chordMidi, bars[1].chordMidi);
});

test('arrangement covers exact duration, including partial last bar, and reacts to tempo edits', () => {
  const plan = planLocalMusic('calm 96 BPM', 60);
  for (const durationSec of [4, 10, 25.125, 60]) {
    const bars = arrangeLocalMusic({ ...plan.params, durationSec }, plan.style);
    assert.equal(bars[0].startSec, 0);
    assert.equal(bars.at(-1)?.endSec, durationSec);
    for (const [index, bar] of bars.entries()) {
      assert.ok(bar.endSec > bar.startSec);
      assert.ok(bar.intensity >= .55 && bar.intensity <= 1);
      if (index) assert.equal(bar.startSec, bars[index - 1].endSec);
      assert.ok(bar.chordMidi.every(midi => Number.isInteger(midi) && midi >= 0 && midi <= 127));
    }
    assert.ok(bars.length <= 40);
  }
  assert.ok(arrangeLocalMusic({ ...plan.params, bpm: 160 }, plan.style).length > arrangeLocalMusic({ ...plan.params, bpm: 55 }, plan.style).length);
});

test('unbounded or malformed music plans are rejected before synthesis', () => {
  for (const duration of [NaN, Infinity, 0, 61]) assert.throws(() => planLocalMusic('music', duration));
  assert.throws(() => planLocalMusic(' ', 10));
  assert.throws(() => planLocalMusic('a'.repeat(1201), 10));
  const plan = planLocalMusic('calm', 10);
  for (const params of [{ ...plan.params, bpm: NaN }, { ...plan.params, rootMidi: 200 },
    { ...plan.params, scaleIntervals: [0, 2, 3, 5, 5, 8, 10] }, { ...plan.params, subBassLevel: Infinity }]) {
    assert.throws(() => arrangeLocalMusic(params, plan.style));
  }
  assert.throws(() => arrangeLocalMusic(plan.params, 'unknown' as LocalMusicStyle));
});

test('actual PCM16 output is checked for container, signal and duration in both channels', async () => {
  const checked = await inspectGeneratedStudioWav(wav([signal, signal]), { frames, channels: 2, sampleRate });
  assert.equal(checked.durationSec, 1);
  assert.ok(checked.peak > .29 && checked.peak <= .301);
  assert.ok(checked.rms > .21 && checked.rms < .22);
  assert.equal((await inspectGeneratedStudioWav(wav([signal]), { frames, channels: 1, sampleRate })).durationSec, 1);
});

test('silence, one silent stereo channel, DC offset, one click and clipped PCM fail', async () => {
  const silence = new Float32Array(frames);
  const click = silence.slice(); click[123] = .5;
  const dc = silence.map(() => .1);
  const clipped = signal.slice(); clipped[123] = 1.2;
  for (const samples of [silence, dc, click, clipped]) {
    await assert.rejects(inspectGeneratedStudioWav(wav([samples]), { frames, channels: 1, sampleRate }));
  }
  await assert.rejects(inspectGeneratedStudioWav(wav([signal, silence]), { frames, channels: 2, sampleRate }));
});

test('wrong WAV format, invalid length, changed header and wrong channel count fail', async () => {
  const correct = wav([signal]);
  await assert.rejects(inspectGeneratedStudioWav(correct, { frames: frames - 1, channels: 1, sampleRate }));
  await assert.rejects(inspectGeneratedStudioWav(correct, { frames, channels: 1, sampleRate: 16_000 }));
  await assert.rejects(inspectGeneratedStudioWav(correct, { frames, channels: 2, sampleRate }));
  const corrupt = new Uint8Array(await correct.arrayBuffer()); corrupt[28] ^= 1;
  await assert.rejects(inspectGeneratedStudioWav(new Blob([corrupt], { type: 'audio/wav' }), { frames, channels: 1, sampleRate }));
  await assert.rejects(inspectGeneratedStudioWav(new Blob([await correct.arrayBuffer()], { type: 'audio/mpeg' }), { frames, channels: 1, sampleRate }));
});

const localIdea='Produziere ein lokales Storyboard mit Erzähler.\nFilmmusik: Ruhig 72 BPM\nSie gehen zum Hafen.';
test('explicit local direction picks a bounded instrumental score without activating public adapters',()=>{
  const plan=planDirectorScore(localIdea,80)!;
  assert.equal(plan.style,'calm');
  assert.equal(plan.params.bpm,72);
  for (let seconds=20; seconds<=1200; seconds++) {
    const duration=planDirectorScore(localIdea,seconds)!.params.durationSec;
    assert.ok(duration>=20&&duration<=40&&duration<=seconds);
  }
  for (const line of ['Dialog [Bo]: Filmmusik: Auto','Ohne Filmmusik','Serie: Filmmusik: Auto']) assert.equal(planDirectorScore(line,80),undefined);
  assert.throws(()=>planDirectorScore(localIdea+'\nFilmmusik: Auto',80));
  assert.throws(()=>planDirectorScore('Filmmusik: Ruhig 161 BPM',80));
  assert.equal(planDirectorScore('Filmmusik: Auto\nEin düsterer Thriller',80)?.style,'suspense');
  const input=prepareWorkspaceFilmRun(localIdea,80,{dataFilm:false,dataNarration:false,allowPublicMedia:false,characters:[]});
  assert.equal(input.mixProjectMusic,true);assert.equal(input.offlineOnly,true);
  assert.equal(input.sendAudioReferences,false);assert.equal(input.localScore,true);
});

test('one project soundtrack survives a lost response and rejects unrelated audio, stale versions and corrupted archives',async()=>{
  let project={id:'p',title:'Hafen',ownerId:'owner',directorMode:'storyboard',directorVoice:'local',version:7,genre:'Drama',status:'Schnittbereit',
    directorInput:{characterId:'',idea:localIdea,localScore:1,offlineOnly:true,generateImages:false,roleDialogue:false,mixProjectMusic:true},
    characterIds:[],scenes:[],assets:[],targetDurationSec:20} as unknown as StudioProject;
  const pcm = Float32Array.from({ length: 20*sampleRate },(_,i)=>signal[i%sampleRate]);
  const blob=audioBufferToWavBlob({length:pcm.length,numberOfChannels:2,sampleRate,getChannelData:()=>pcm});
  const url='data:audio/wav;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
  let rendered=0,saved=0;
  const abort=new AbortController();
  const io: Parameters<typeof prepareDirectorScore>[1]={
    render: async()=>{rendered++;return url;},
    save: async request=>{
      const asset:ProjectAsset={...request,id:'music',createdAt:'now'};
      const result=await admitDirectorScore(project,asset,request.expectedVersion);
      assert.equal(result.status,200);assert.ok(!result.existing);
      saved++;project={...project,assets:[result.asset]};abort.abort();
      return {asset:result.asset,project};
    }
  };
  assert.equal(prepareWorkspaceFilmResume(project,false).localScore,true);
  await assert.rejects(prepareDirectorScore(project,io,abort.signal),{name:'AbortError'});
  const resumed=await prepareDirectorScore(project,io);
  assert.equal(resumed,project);
  assert.equal(resumed.assets[0].modelId,SCORE_MODEL);
  assert.equal((await admitDirectorScore(project,project.assets[0],1)).status,409);
  assert.equal((await admitDirectorScore(project,{...project.assets[0],url:'data:audio/wav;base64,UkZGSA=='},7)).status,400);
  assert.deepEqual(await admitDirectorScore(project,project.assets[0],7),{status:200,existing:true,asset:project.assets[0]});
  await assert.rejects(prepareDirectorScore({...project,assets:[{...project.assets[0],audioDigest:'0'.repeat(64)}]},io));
  await assert.rejects(prepareDirectorScore({...project,assets:[...project.assets,...project.assets]},io));
  const alias:ProjectAsset={...project.assets[0],id:'alias',type:'audio',modelId:'other'};
  const ambiguous={...project,assets:[...project.assets,alias]};
  await assert.rejects(prepareDirectorScore(ambiguous,io));
  assert.equal((await admitDirectorScore(ambiguous,project.assets[0],7)).status,409);
  assert.equal(rendered,1);assert.equal(saved,1);
});

// A real PCM fixture and the actual production coordinator, with no browser or
// server process. A successful MP4 DTO below is deliberately a test double.
import { runAutonomousFilmProduction } from '../lib/filmProductionPipeline.ts';
import { castAudioDigest } from '../lib/castTimeline.mjs';
import { scoreTitle, projectScorePlan } from '../src/zero/studio/directorScore.ts';
import { readProductionAudio } from '../lib/sourceAudioProvenance.ts';

async function scoredEpisode(silent = false): Promise<StudioProject> {
  const project: StudioProject = {
    id:'score-project', ownerId:'owner', title:'Hafen', logline:'Am Wasser', genre:'Drama',
    concept:'Hafen', story:'Eine Reise', screenplay:'Am Wasser', characterIds:[],
    directorMode:'storyboard', directorVoice:'local', version:7, status:'Schnittbereit',
    directorInput:{characterId:'',idea:localIdea,localScore:1,offlineOnly:true,generateImages:false,roleDialogue:false,mixProjectMusic:true},
    scenes:[{ id:'scene-1',index:1,title:'Hafen',location:'Hafen',timeOfDay:'Nacht',cameraMovement:'Statisch',characterIds:[],
      narrationText:'Sie gehen zum Hafen.',dialogueText:'',subtitleText:'Sie gehen zum Hafen.',soundCue:'Wind',imagePrompt:'Hafen',videoPrompt:'Hafen',
      durationSec:20,status:'Szenenbereit',audioDataUrl:'data:audio/wav;base64,AAAA' }],
    assets:[],snapshots:[],targetDurationSec:20,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',
  };
  const plan=projectScorePlan(project);
  const pcm=Float32Array.from({length:20*sampleRate},(_,i)=>silent?0:signal[i%sampleRate]);
  const blob=audioBufferToWavBlob({length:pcm.length,numberOfChannels:2,sampleRate,getChannelData:()=>pcm});
  const url='data:audio/wav;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
  project.assets=[{id:'score',type:'music',modelId:SCORE_MODEL,title:scoreTitle(plan),durationSec:20,url,
    audioDigest:await castAudioDigest(url),createdAt:'2026-01-01T00:00:00.000Z'}];
  return project;
}
function scoreExportDto(musicSource?: {sha256:string;sizeBytes:number}) {
  const blob=new Blob(['fixture MP4'],{type:'video/mp4'});
  return {videoUrl:'blob:score-fixture',mimeType:'video/mp4',blob,durationSec:20,sizeBytes:blob.size,
    hasAudioTrack:true,audioTrackMetadataVerified:true,videoDecodeVerified:true,audioPlaybackVerified:false as const,
    browserAudioTrackDetected:true,...(musicSource?{verifiedMusicSource:musicSource}:{})};
}

test('archived score must contain valid PCM even when its exact URL digest is consistent',async()=>{
  const project=await scoredEpisode(true);
  await assert.rejects(prepareDirectorScore(project,{
    render:async()=>assert.fail('Do not replace a corrupt archive'),
    save:async()=>assert.fail('Do not replace a corrupt archive'),
  }));
});

test('read-only alternative narration keeps the confirmed score without synthesis or project writes',async()=>{
  const project=await scoredEpisode();
  const music=(await readProductionAudio(project.assets[0].url)).identity;
  let rendered=0;
  const result=await runAutonomousFilmProduction({
    createDraft:async()=>({project}),preserveProject:true,resumeSavedProject:true,
    prepareScore:async()=>assert.fail('Read-only cut must not invoke the score preparation/write service'),
    saveProject:async()=>assert.fail('Read-only cut must not write scenes'),
    generateVoiceover:async()=>assert.fail('Existing voice is present'),
    renderVideo:async (saved)=>{rendered++;assert.equal(saved.assets[0].url,project.assets[0].url);return scoreExportDto(music);},
  });
  assert.equal(rendered,1);assert.equal(result.project,project);
});

test('a speech-only MP4 confirmation is not proof of the requested score',async()=>{
  const project=await scoredEpisode();
  await assert.rejects(runAutonomousFilmProduction({
    createDraft:async()=>({project}),resumeSavedProject:true,
    prepareScore:async()=>project,saveProject:async()=>assert.fail('Unchanged cut must not be rewritten'),
    renderVideo:async()=>scoreExportDto(),
  }),/Musik|Tonspur/);
});

import { conflictsWithDirectorScore } from '../server/directorScore.ts';
test('explicit score cannot be displaced by generic music or an audio asset with the same bytes',async()=>{
  const project=await scoredEpisode();
  const score=project.assets[0];
  assert.equal(conflictsWithDirectorScore(project,{...score,modelId:'other'}),true);
  assert.equal(conflictsWithDirectorScore(project,{...score,type:'audio',modelId:'other'}),true);
  assert.equal(conflictsWithDirectorScore(project,{...score,type:'audio',modelId:'other',url:' '+score.url+' '}),true);
  assert.equal(conflictsWithDirectorScore(project,{...score,type:'audio',modelId:'other',url:'data:audio/wav;base64,AAAA'}),false);
  assert.equal(conflictsWithDirectorScore(project,score),false);
  assert.equal(conflictsWithDirectorScore({...project,directorInput:undefined,assets:[]},{...score,modelId:'other'}),false);
});

test('previously verified music cannot be regenerated after the saved timeline loses its score',async()=>{
  const project=await scoredEpisode();
  await assert.rejects(runAutonomousFilmProduction({
    createDraft:async()=>({project}),
    saveProject:async(_id,scenes)=>({...project,scenes,assets:[]}),
    prepareScore:async()=>assert.fail('Previously confirmed music must never be replaced'),
    renderVideo:async()=>assert.fail('No render without archived score'),
  }),/Filmmusik|Musik/);
});

test('a recovered storyboard cannot use another music source or expose mutable proof to its renderer',async()=>{
  const project=await scoredEpisode();
  const identity=(await readProductionAudio(project.assets[0].url)).identity;
  const io:Parameters<typeof runAutonomousFilmProduction>[0]={
    createDraft:async()=>({project,expectedScoreSource:{...identity,sha256:'b'.repeat(64)}}),resumeSavedProject:true,preserveProject:true,
    saveProject:async()=>assert.fail('No project write'),
    renderVideo:async()=>assert.fail('Wrong score must stop before render'),
  };
  await assert.rejects(runAutonomousFilmProduction(io),/Musikquelle/);
  io.createDraft=async()=>({project,expectedScoreSource:identity});
  io.renderVideo=async(_project,_progress,_signal,source)=>{
    assert.deepEqual(source?.identity,identity);
    const altered={...identity,sha256:'b'.repeat(64)};
    Object.assign(source!.identity,altered);
    return scoreExportDto(altered);
  };
  await assert.rejects(runAutonomousFilmProduction(io),/Musikspur/);
});
