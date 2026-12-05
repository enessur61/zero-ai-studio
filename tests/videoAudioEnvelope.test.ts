import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duckSceneSound, musicGainEnvelope, sceneSoundDialogueEnvelope, scheduleMusicGain, type GainPoint } from '../lib/videoAudioEnvelope.ts';

function gainAt(points: GainPoint[], t: number): number {
  const i=points.findIndex(p=>p.timeSec>=t);
  if(i<=0) return points[0].gain;
  const a=points[i-1],b=points[i];
  return a.gain+(b.gain-a.gain)*(t-a.timeSec)/(b.timeSec-a.timeSec);
}
function valid(points: GainPoint[], duration: number) {
  assert.deepEqual(points[0],{timeSec:0,gain:0});
  assert.deepEqual(points.at(-1),{timeSec:duration,gain:0});
  points.forEach((p,i)=>{assert.ok(Number.isFinite(p.gain)&&p.gain>=0&&p.gain<=0.85); if(i)assert.ok(p.timeSec>points[i-1].timeSec);});
}
test('music alone fades in and out, including 1200 seconds',()=>{
  for(const d of [0.1,2,80,1200]){const p=musicGainEnvelope(d,[]);valid(p,d);assert.ok(Math.abs(gainAt(p,d/2)-0.85)<1e-9);}
});
test('voice buffer ducks only its actual scheduled span and ramps',()=>{
  const p=musicGainEnvelope(80,[{offsetSec:20,durationSec:3}]);valid(p,80);
  assert.equal(gainAt(p,19),0.85);assert.ok(gainAt(p,19.91)<0.85);assert.ok(gainAt(p,20)<=0.220000001);assert.ok(gainAt(p,22.9)<=0.220000001);assert.equal(gainAt(p,24),0.85);
});
test('overlapping or adjacent ramps remain ducked without gain spikes',()=>{
  const p=musicGainEnvelope(80,[{offsetSec:12.3,durationSec:1},{offsetSec:10,durationSec:2},{offsetSec:11,durationSec:1.5}]);valid(p,80);
  for(let t=10;t<=13.3;t+=0.01)assert.ok(gainAt(p,t)<=0.220000001);
});
test('voice at both edges stays below nominal combined peak',()=>{
  for(const d of [0.1,2,80,1200]){const p=musicGainEnvelope(d,[{offsetSec:0,durationSec:d/2},{offsetSec:d/2,durationSec:d}]);valid(p,d);for(let i=0;i<=100;i++)assert.ok(gainAt(p,d*i/100)+0.72<=0.940000001);}
});
test('one absolute clock, no automation events after film end',()=>{
  const points=musicGainEnvelope(1200,[{offsetSec:1198,durationSec:2}]);const calls:number[][]=[];
  scheduleMusicGain({setValueAtTime:(...args:number[])=>{calls.push(args);return {} as AudioParam;},linearRampToValueAtTime:(...args:number[])=>{calls.push(args);return {} as AudioParam;}},10,points);
  assert.deepEqual(calls,points.map(p=>[p.gain,10+p.timeSec]));assert.deepEqual(calls.at(-1),[0,1210]);
});
test('invalid timelines fail closed',()=>{
  for(const d of [0,NaN,1201,Infinity])assert.throws(()=>musicGainEnvelope(d,[]),RangeError);
  assert.throws(()=>musicGainEnvelope(80,[{offsetSec:80,durationSec:1}]),RangeError);
  assert.throws(()=>musicGainEnvelope(80,[{offsetSec:0,durationSec:NaN}]),RangeError);
});

const effect = [{timeSec:5,gain:0}, {timeSec:5.1,gain:0.04}, {timeSec:8.9,gain:0.04}, {timeSec:9,gain:0}];
const duckedEffect = duckSceneSound(effect, sceneSoundDialogueEnvelope(12, [{ offsetSec:6, durationSec:1 }]));
assert.deepEqual(duckedEffect[0], effect[0]);
assert.deepEqual(duckedEffect.at(-1), effect.at(-1));
assert.equal(duckedEffect.find(point => point.timeSec === 6)?.gain, 0.04 * 0.55);
assert.equal(duckedEffect.find(point => point.timeSec === 8.9)?.gain, 0.04);
assert.deepEqual(duckSceneSound(effect, sceneSoundDialogueEnvelope(12, [])), effect);
