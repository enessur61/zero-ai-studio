import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildVideoSubtitleCues, subtitleAtFrame, videoSubtitlesToSrt } from '../lib/videoSubtitles.ts';

const long = 'Ein langer deutscher Sprechertext muss vollständig dargestellt werden, auch wenn mehrere Zeilen und aufeinanderfolgende Untertitel nötig sind.';
const fps = 24;
const joined = (cues: ReturnType<typeof buildVideoSubtitleCues>[number]) => cues.map(cue => cue.text).join(' ');

test('all words appear once in order, and each cue has at least one frame', () => {
  const [cues] = buildVideoSubtitleCues([{subtitleText:long}], [{frameCount:240}], fps);
  assert.ok(cues.length > 1);
  assert.equal(joined(cues),long);
  assert.equal(cues[0].startFrame,0);
  assert.equal(cues.at(-1)?.endFrame,240);
  cues.forEach((c,i)=>{assert.ok(c.endFrame>c.startFrame);if(i)assert.equal(c.startFrame,cues[i-1].endFrame);});
});
test('decoded voice duration governs estimated cue window, not raw scene duration',()=>{
  const [a,b]=buildVideoSubtitleCues([{narrationText:long},{subtitleText:'Nächste Szene'}],[{frameCount:240},{frameCount:240}],fps,new Map([[0,3.5]]));
  assert.equal(a.at(-1)?.endFrame,84);
  assert.equal(subtitleAtFrame(a,84),'');
  assert.equal(b[0].startFrame,240);
  assert.equal(subtitleAtFrame(b,240),'Nächste Szene');
});
test('voice fitted to scene cannot extend subtitles into next scene',()=>{
  const [a,b]=buildVideoSubtitleCues([{subtitleText:'A'},{subtitleText:'B'}],[{frameCount:48},{frameCount:48}],fps,new Map([[0,10]]));
  assert.equal(a[0].endFrame,48);assert.equal(subtitleAtFrame(a,48),'');assert.equal(subtitleAtFrame(b,48),'B');
});
test('single-frame scenes retain text rather than drop pages',()=>{
  const [cues]=buildVideoSubtitleCues([{subtitleText:long}],[{frameCount:1}],fps);assert.equal(cues.length,1);assert.equal(joined(cues),long);
});
test('SRT and burned captions share frame boundaries, including 20 minutes',()=>{
  const cues=buildVideoSubtitleCues([{subtitleText:'Start'},{subtitleText:'Ende'}],[{frameCount:1198*fps},{frameCount:2*fps}],fps);
  assert.equal(videoSubtitlesToSrt(cues,fps),'1\n00:00:00,000 --> 00:19:58,000\nStart\n\n2\n00:19:58,000 --> 00:20:00,000\nEnde');
  assert.equal(subtitleAtFrame(cues[1],1200*fps-1),'Ende');
});
test('fallback text, empty scenes, Unicode and whitespace',()=>{
  const [a,b,c]=buildVideoSubtitleCues([{subtitleText:'  ',narrationText:'ÄÖÜ  İstanbul 😀'},{},{subtitleText:'🚀'.repeat(100)}],[{frameCount:48},{frameCount:48},{frameCount:48}],fps);
  assert.equal(joined(a),'ÄÖÜ İstanbul 😀');assert.deepEqual(b,[]);assert.equal(c[0].startFrame,96);assert.equal(joined(c),'🚀'.repeat(100));
});
test('invalid frame plans fail closed',()=>{
  assert.throws(()=>buildVideoSubtitleCues([{}],[{frameCount:1200*fps+1}],fps),RangeError);
  assert.throws(()=>buildVideoSubtitleCues([{}],[{frameCount:-1}],fps),RangeError);
  assert.throws(()=>buildVideoSubtitleCues([{}],[],fps),RangeError);
});
test('varied short and long durations preserve text and boundaries',()=>{
  for(const n of [1,2,3,7,24,80,240,1200*fps]) {
    const [cues]=buildVideoSubtitleCues([{subtitleText:long}],[{frameCount:n}],fps);
    assert.equal(joined(cues),long);assert.equal(cues.at(-1)?.endFrame,n);assert.ok(cues.every(c=>c.endFrame>c.startFrame));
  }
});

test('captions respect a scene-local speech onset and keep the global scene offset', () => {
  const scenes = [{}, { subtitleText: 'Eine Nachricht im Dunkeln.' }];
  const spans = [{ frameCount: 48 }, { frameCount: 48 }];
  const cues = buildVideoSubtitleCues(scenes, spans, 24, new Map([[1, { startSec: 0.25, endSec: 1.5 }]]));
  assert.deepEqual(cues[1], [{ startFrame: 54, endFrame: 84, text: scenes[1].subtitleText }]);
  assert.equal(subtitleAtFrame(cues[1], 53), '');
});
