import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewNewFilmVideoRoutes } from '../src/zero/intelligence/filmMediaRouter.ts';
const fixture = (route='audio', overrides={}) => {
  const calls=[];
  return {calls,probes:{review:async(models)=>{calls.push([...models]);},optionalAudio:async()=>{calls.push('optional');return route;},...overrides}};
};
test('all required contracts reviewed exactly once; no optional probe for required-only film', async()=>{
  const f=fixture();assert.equal(await reviewNewFilmVideoRoutes({required:['ltx23','ltx25audio','ltx23'],optionalAudio:false},f.probes),undefined);
  assert.deepEqual(f.calls,[['ltx23','ltx25audio']]);
});
test('optional-only film confirms audio route before speech; no ordinary video probe',async()=>{
  const f=fixture();assert.equal(await reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),'audio');assert.deepEqual(f.calls,['optional']);
});
test('definite audio contract rejection requires ordinary video readiness before speech',async()=>{
  const f=fixture('separate-track');assert.equal(await reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),'separate-track');assert.deepEqual(f.calls,['optional',['ltx23']]);
  const g=fixture('separate-track');assert.equal(await reviewNewFilmVideoRoutes({required:['ltx23'],optionalAudio:true},g.probes),'separate-track');assert.deepEqual(g.calls,[['ltx23'],'optional']);
});
test('already required audio contract is reused, not probed twice',async()=>{
  const f=fixture();assert.equal(await reviewNewFilmVideoRoutes({required:['ltx25audio'],optionalAudio:true},f.probes),'audio');assert.deepEqual(f.calls,[['ltx25audio']]);
});
test('uncertain audio status never authorizes ordinary fallback',async()=>{
  const f=fixture('audio',{optionalAudio:async()=>{throw Error('network uncertain')}});await assert.rejects(reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),/network uncertain/);assert.deepEqual(f.calls,[]);
});
test('mandatory or fallback failure stops the plan before any further work',async()=>{
  const f=fixture('separate-track',{review:async()=>{throw Error('unavailable')}});
  await assert.rejects(reviewNewFilmVideoRoutes({required:['ltx23'],optionalAudio:true},f.probes),/unavailable/);assert.deepEqual(f.calls,[]);
  await assert.rejects(reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),/unavailable/);assert.deepEqual(f.calls,['optional']);
});
test('malformed runtime contracts and optional decisions fail closed',async()=>{
  const f=fixture('unknown');await assert.rejects(reviewNewFilmVideoRoutes({required:['unknown'],optionalAudio:true},f.probes),/Unbekannter/);assert.deepEqual(f.calls,[]);
  await assert.rejects(reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),/Unbekannter/);assert.deepEqual(f.calls,['optional']);
});
test('cancellation before and after each probe cannot authorize a route',async()=>{
  const f=fixture();await assert.rejects(reviewNewFilmVideoRoutes({required:['ltx23'],optionalAudio:true},f.probes,AbortSignal.abort()),{name:'AbortError'});assert.deepEqual(f.calls,[]);
  for(const phase of ['required','optional','fallback']){
    const c=new AbortController(),calls=[];
    const probes={review:async(models)=>{calls.push([...models]);if(phase!=='optional')c.abort()},optionalAudio:async()=>{calls.push('optional');if(phase==='optional')c.abort();return 'separate-track'}};
    await assert.rejects(reviewNewFilmVideoRoutes({required:phase==='required'?['ltx23']:[],optionalAudio:true},probes,c.signal),{name:'AbortError'});
    assert.deepEqual(calls,phase==='required'?[['ltx23']]:phase==='optional'?['optional']:['optional',['ltx23']]);
  }
});
