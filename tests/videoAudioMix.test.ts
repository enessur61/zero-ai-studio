import { castCaptionWindows } from '../lib/castCaptionWindows.mjs';
import assert from 'node:assert/strict';
import { isNarratorDirection, narratorDirectionForScene, narratorSceneGain } from '../lib/narratorDirection.ts';
import { test } from 'node:test';
import { videoAudioGains, videoAudioTiming, startVideoAudioSource, fitVideoVoiceTiming, voiceGainEnvelope, fitDecodedVoiceTiming, assertCompleteVoiceTiming } from '../lib/videoAudioMix.ts';

test('music and voice leave nominal PCM headroom', () => {
  const mix = videoAudioGains(true, true);
  assert.ok(mix.music + mix.voice < 1);
  assert.ok(mix.voice > mix.music * 3);
  assert.equal(videoAudioGains(false, true).voice, 0.9);
  assert.equal(videoAudioGains(true, false).music, 0.85);
  assert.deepEqual(videoAudioGains(false, false), { music: 0, voice: 0 });
});
test('short music loops for the whole film including 20 minutes', () => {
  for (const duration of [80, 95, 1200]) {
    assert.deepEqual(videoAudioTiming('music', 25, duration), {offsetSec:0,durationSec:duration,loop:true});
    assert.deepEqual(videoAudioTiming('music', duration, duration), {offsetSec:0,durationSec:duration,loop:false});
    assert.deepEqual(videoAudioTiming('music', duration+1, duration), {offsetSec:0,durationSec:duration,loop:false});
  }
});
test('voices never loop or extend across scene boundaries', () => {
  assert.deepEqual(videoAudioTiming('voice', 3, 80, 20, 20), {offsetSec:20,durationSec:3,loop:false});
  assert.deepEqual(videoAudioTiming('voice', 30, 80, 20, 20), {offsetSec:20,durationSec:20,loop:false});
  assert.deepEqual(videoAudioTiming('voice', 30, 80, 79, 10), {offsetSec:79,durationSec:1,loop:false});
});
test('all sources use one audio clock origin', () => {
  const calls: number[][] = [];
  const source = { start: (...args: number[]) => { calls.push(args); } };
  startVideoAudioSource(source, 5, videoAudioTiming('music',25,80));
  startVideoAudioSource(source, 5, videoAudioTiming('voice',3,80,20,20));
  assert.deepEqual(calls, [[5,0,80],[25,0,3]]);
});
test('invalid timing fails before scheduling', () => {
  for (const args of [[0,80,0,20],[NaN,80,0,20],[10,80,80,20],[10,80,-1,20],[10,80,0,0]]) {
    assert.throws(() => videoAudioTiming('voice', args[0], args[1], args[2], args[3]), RangeError);
  }
});

test('voice edge fades preserve playback-clock duration, including accelerated speech', () => {
  const timing = fitVideoVoiceTiming(9, 80, 20, 6);
  const points = voiceGainEnvelope(timing, 0.72);
  assert.deepEqual(points[0], { timeSec: 20, gain: 0 });
  assert.deepEqual(points.at(-1), { timeSec: 26, gain: 0 });
  assert.ok(Math.abs(points[1].timeSec - 20.008) < 1e-9);
  assert.ok(Math.abs(points[2].timeSec - 25.985) < 1e-9);
  assert.equal(points[1].gain, 0.72);
  assert.equal(points[2].gain, 0.72);
  assert.ok(timing.sourceDurationSec > timing.durationSec);
});
test('very short voice segments have ordered non-overlapping fades', () => {
  const points = voiceGainEnvelope({ offsetSec: 0, durationSec: 0.003, loop: false }, 0.9);
  assert.equal(points.at(-1)?.timeSec, 0.003);
  assert.ok(points.every((point, index) => index === 0 || point.timeSec > points[index - 1].timeSec));
  assert.deepEqual(points.map(point => point.gain), [0, 0.9, 0.9, 0]);
});
test('invalid voice gain automation is rejected before recording', () => {
  const normal = { offsetSec: 1, durationSec: 1, loop: false };
  for (const timing of [{ ...normal, offsetSec: -1 }, { ...normal, durationSec: 0 }, { ...normal, loop: true }, { ...normal, durationSec: NaN }]) {
    assert.throws(() => voiceGainEnvelope(timing, 0.9), RangeError);
  }
  for (const gain of [-1, 1.1, NaN, Infinity]) assert.throws(() => voiceGainEnvelope(normal, gain), RangeError);
});

function decodedVoice(duration: number, signalEnds: readonly number[]) {
  const sampleRate = 16000, length = Math.round(duration * sampleRate);
  const pcm = signalEnds.map(end => {
    const samples = new Float32Array(length);
    samples.fill(0.2, 0, Math.round(end * sampleRate));
    return samples;
  });
  return { duration, sampleRate, length, numberOfChannels: pcm.length, getChannelData: (i: number) => pcm[i] };
}

test('quiet tail is used before accelerating speech, preserving the original PCM and its pitch', () => {
  const voice = decodedVoice(4.5, [3.8, 3.8]);
  const original = voice.getChannelData(0).slice();
  const t = fitDecodedVoiceTiming(voice, 80, 20, 4);
  assert.equal(t.playbackRate, 1);
  assert.equal(t.trimmedSilenceSec, 0.5);
  assert.equal(t.sourceDurationSec, 4);
  assert.equal(t.truncatedSourceSec, 0);
  assert.deepEqual(voice.getChannelData(0), original);
  assertCompleteVoiceTiming(t, true, '02:13 Uhr');
});
test('activity in either channel prevents trimming speech; an 80ms tail stays intact', () => {
  const voice = decodedVoice(4.5, [3.8, 4.4]);
  const t = fitDecodedVoiceTiming(voice, 80, 20, 4);
  assert.ok(Math.abs(t.trimmedSilenceSec - 0.02) < 1e-9);
  assert.ok(t.playbackRate > 1);
  assert.equal(t.truncatedSourceSec, 0);
  const active = fitDecodedVoiceTiming(decodedVoice(5, [5, 5]), 80, 20, 4);
  assert.equal(active.trimmedSilenceSec, 0);
  assert.ok(active.truncatedSourceSec > 0);
  assert.throws(() => assertCompleteVoiceTiming(active, true, 'Die Tür'), /Die Tür.*nicht vollständig/);
  assert.doesNotThrow(() => assertCompleteVoiceTiming(active, false, 'Die Tür'));
});
test('a fitting recording with immediate speech stays unchanged; missing PCM metadata uses the original fit', () => {
  const t = fitDecodedVoiceTiming(decodedVoice(3, [3]), 80, 20, 4);
  assert.equal(t.playbackRate, 1);
  assert.equal(t.trimmedSilenceSec, 0);
  assert.deepEqual(fitDecodedVoiceTiming({ duration: 5 }, 80, 20, 4), { ...fitVideoVoiceTiming(5, 80, 20, 4), trimmedSilenceSec: 0 });
});
test('leading silence is skipped without moving the scene or accelerating the recording', () => {
  const voice = decodedVoice(4.4, [4.4]);
  voice.getChannelData(0).fill(0, 0, 8000);
  const timing = fitDecodedVoiceTiming(voice, 80, 20, 4);
  assert.equal(timing.offsetSec, 20);
  assert.equal(timing.sourceOffsetSec, 0.48);
  assert.equal(timing.playbackRate, 1);
  assert.equal(timing.truncatedSourceSec, 0);
  const starts: number[][] = [];
  startVideoAudioSource({ start: (...args: number[]) => { starts.push(args); } }, 1, timing);
  assert.equal(starts[0][0], 21);
  assert.equal(starts[0][1], 0.48);
});
test('tail inspection is bounded and does not erase non-quiet or non-finite activity', () => {
  const long = decodedVoice(10, [2]);
  assert.equal(fitDecodedVoiceTiming(long, 80, 20, 4).trimmedSilenceSec, 2);
  const quiet = decodedVoice(4.5, [3.8]);
  quiet.getChannelData(0)[quiet.length - 1] = 0.003;
  assert.equal(fitDecodedVoiceTiming(quiet, 80, 20, 4).trimmedSilenceSec, 0);
  quiet.getChannelData(0)[quiet.length - 1] = NaN;
  assert.equal(fitDecodedVoiceTiming(quiet, 80, 20, 4).trimmedSilenceSec, 0);
});

test('low recording noise at both edges can be skipped to keep the original voice pitch', () => {
  const voice = decodedVoice(3.2, [3.2, 3.2]);
  for (let channel = 0; channel < voice.numberOfChannels; channel++) {
    const pcm = voice.getChannelData(channel);
    pcm.fill(0.001, 0, Math.round(0.4 * voice.sampleRate));
    pcm.fill(-0.001, Math.round(2.8 * voice.sampleRate));
  }
  const fit = fitDecodedVoiceTiming(voice, 80, 20, 2.7);
  assert.equal(fit.playbackRate, 1);
  assert.equal(fit.offsetSec, 20);
  assert.equal(fit.sourceOffsetSec, 0.38);
  assertCompleteVoiceTiming(fit, true, '02:13 Uhr');

  // A quiet spoken ending on just one channel still constrains the fit.
  voice.getChannelData(1).fill(0.003, Math.round(2.8 * voice.sampleRate));
  const tooShort = fitDecodedVoiceTiming(voice, 80, 20, 2.7);
  assert.ok(tooShort.truncatedSourceSec > 0);
  assert.throws(() => assertCompleteVoiceTiming(tooShort, true, '02:13 Uhr'), /nicht vollständig/);
});

test('thriller narration moves from restrained to quiet to urgent within existing mix headroom', () => {
  const scene = { title: 'Die Spur', soundCue: '', narrationText: 'Sie legte den Schlüssel zurück.' };
  const quiet = { ...scene, soundCue: 'Leises Klopfen' };
  const urgent = { ...quiet, title: 'Die letzte Wendung' };
  assert.deepEqual([scene, quiet, urgent].map(shot => narratorDirectionForScene('Neo-Noir Mystery Thriller', shot)), ['restrained', 'quiet', 'urgent']);
  const levels = [scene, quiet, urgent].map(shot => narratorSceneGain('Thriller', shot));
  assert.ok(levels[1] < levels[0] && levels[0] < levels[2] && levels[2] <= 1);
  assert.equal(narratorSceneGain('Komödie', quiet), 1);
  assert.equal(narratorSceneGain('Thriller', { ...quiet, dialogueText: 'Geh weg.' }), 1);
  assert.equal(narratorSceneGain('Thriller', { ...quiet, speechTurns: [{ speakerId: 'narrator' }, { speakerId: 'mara' }] }), 1);
  assert.equal(isNarratorDirection('quiet'), true);
  assert.equal(isNarratorDirection('constructor'), false);
});

test('verified cast keeps exact turn windows when short silent onset fits the scene', () => {
  const voice = decodedVoice(3, [3]);
  voice.getChannelData(0).fill(0, 0, 544);
  const turns = [{speakerId:'a',text:'Wir sind da.'},{speakerId:'b',text:'Ja!'}];
  const clock = {sampleRate:16000,totalSamples:48000,spans:[
    {speakerId:'a',startSample:0,endSample:16000},{speakerId:'b',startSample:18000,endSample:48000},
  ]};
  const normal = fitDecodedVoiceTiming(voice,80,20,4);
  assert.equal(normal.sourceOffsetSec,.014);
  const exact = fitDecodedVoiceTiming(voice,80,20,4,true);
  assert.equal(exact.sourceOffsetSec,undefined);
  assert.deepEqual(castCaptionWindows(clock,exact,turns,96,24),[
    {startFrame:0,endFrame:24,text:turns[0].text},{startFrame:27,endFrame:72,text:turns[1].text},
  ]);
  assert.deepEqual(fitDecodedVoiceTiming(voice,80,20,2,true),fitDecodedVoiceTiming(voice,80,20,2));
});
