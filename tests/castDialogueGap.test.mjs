import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compactCastGapSeconds as gap, directedCastGapSeconds as directed} from '../lib/castDialogueGap.mjs';
const turn=(speakerId,text)=>({speakerId,text});
test('same-speaker continuation keeps short base gaps but responds to terminal cues',()=>{
  assert.equal(gap(turn('a','Weiter.'),turn('a','Ja.')),0.06);
  assert.equal(gap(turn('a','Warum?'),turn('a','Deshalb.')),0.08);
  assert.equal(gap(turn('a','Warte…'),turn('a','Deshalb.')),0.12);
});
test('ordinary speaker changes have 100 ms',()=>{
  assert.equal(gap(turn('a','Hallo.'),turn('b','Hallo.')),0.1);
  assert.equal(gap(turn('narrator','Er sagte:'),turn('b','Hallo.')),0.12);
});
test('question, exclamation and ellipsis retain 140 ms reaction time',()=>{
  for(const text of ['Warum?','Halt!','„Was?“  ','»Halt!«'])
    assert.equal(gap(turn('a',text),turn('b','Antwort.')),0.14);
  assert.equal(gap(turn('a','Warte…'),turn('b','Antwort.')),0.18);
});
test('punctuation and authored performance cue shape compact and full cast gaps',()=>{
  assert.equal(gap(turn('a','Weiter.'),turn('b','Ja.')),0.1);
  assert.equal(gap(turn('a','Weiter,'),turn('b','Ja.')),0.12);
  assert.equal(gap(turn('a','Weiter?'),turn('b','Ja.'),'actor-quiet'),0.17);
  assert.equal(gap(turn('a','Weiter?'),turn('b','Ja.'),'actor-urgent'),0.12);
  assert.equal(directed(turn('a','Weiter,'),turn('b','Ja.')),0.2);
  assert.equal(directed(turn('a','Weiter?'),turn('b','Ja.'),'actor-quiet'),0.25);
  assert.equal(directed(turn('a','Weiter?'),turn('b','Ja.'),'actor-urgent'),0.2);
  assert.equal(directed(turn('a','Nein…'),turn('b','Ja.'),'actor-quiet'),0.25);
  assert.ok(directed(turn('a','Weiter.'),turn('a','Ja.'),'actor-quiet') <= 0.25);
});
test('integer sample gaps at supported production rates',()=>{
  for(const rate of [8000,16000,22050,24000,44100,48000,96000,192000]) {
    assert.deepEqual([gap(turn('a','Ja.'),turn('a','Ja.')),gap(turn('a','Ja.'),turn('b','Ja.')),gap(turn('a','Ja!'),turn('b','Ja.'))].map(seconds=>Math.round(seconds*rate)),[60,100,140].map(ms=>Math.round(ms*rate/1000)));
  }
});
