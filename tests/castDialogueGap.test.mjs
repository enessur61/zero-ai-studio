import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compactCastGapSeconds as gap} from '../lib/castDialogueGap.mjs';
const turn=(speakerId,text)=>({speakerId,text});
test('same-speaker continuation has 60 ms even after punctuation',()=>{
  assert.equal(gap(turn('a','Weiter.'),turn('a','Ja.')),0.06);
  assert.equal(gap(turn('a','Warum?'),turn('a','Deshalb.')),0.06);
});
test('ordinary speaker changes have 100 ms',()=>{
  assert.equal(gap(turn('a','Hallo.'),turn('b','Hallo.')),0.1);
  assert.equal(gap(turn('narrator','Er sagte:'),turn('b','Hallo.')),0.1);
});
test('question, exclamation and ellipsis retain 140 ms reaction time',()=>{
  for(const text of ['Warum?','Halt!','Warte…','„Was?“  ','»Halt!«'])
    assert.equal(gap(turn('a',text),turn('b','Antwort.')),0.14);
});
test('integer sample gaps at supported production rates',()=>{
  for(const rate of [8000,16000,22050,24000,44100,48000,96000,192000]) {
    assert.deepEqual([gap(turn('a','Ja.'),turn('a','Ja.')),gap(turn('a','Ja.'),turn('b','Ja.')),gap(turn('a','Ja!'),turn('b','Ja.'))].map(seconds=>Math.round(seconds*rate)),[60,100,140].map(ms=>Math.round(ms*rate/1000)));
  }
});
