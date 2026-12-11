import assert from 'node:assert/strict';
import { test } from 'node:test';
import {compileSpatialStage,spatialCamera,spatialJoint,spatialSet} from '../lib/spatialStage.mjs';
import {distance} from '../src/zero/vendor/gl-matrix/vec3.mjs';

test('standalone cues, conflict fallback and bounded text',()=>{
  assert.deepEqual(compileSpatialStage('Kameraperspektive: nah. Raumausstattung: Labor.'),{framing:'nah',set:'labor'});
  assert.deepEqual(compileSpatialStage('Keine Kameraperspektive: nah. Raumausstattung: Labor. Raumausstattung: Industrie.'),{framing:undefined,set:undefined});
  assert.equal(compileSpatialStage('x'.repeat(8193)).framing,undefined);
});
test('3D joints preserve both bone lengths in several oriented planes',()=>{
  for(const axis of [[1,0,0],[0,1,0],[0,0,1],[1/Math.sqrt(3),1/Math.sqrt(3),1/Math.sqrt(3)]]){
    const start=[1,2,3], legacy=[1.6,2.7,3.8];
    for(let i=1;i<200;i++){
      const end=start.map((x,j)=>x+axis[j]*i/100), j=spatialJoint(start,end,legacy,1,1);
      assert.ok(Math.abs(distance(start,j)-1)<1e-9); assert.ok(Math.abs(distance(j,end)-1)<1e-9);
    }
  }
  const legacy=[1,1,0];assert.equal(spatialJoint([0,0,0],[4,0,0],legacy,1,1),legacy);
  assert.equal(spatialJoint([0,0,0],[0,0,0],legacy,1,1),legacy);
  assert.equal(spatialJoint([0,0,0],[1,0,0],[.5,0,0],1,1)[1],0);
});
test('camera framing stays local and does not change legacy camera',()=>{
  const eye=[-.4,1.5,-3],target=[0,1,0];
  assert.deepEqual(spatialCamera(undefined,eye,target,0,0,'walk'),{eye,target});
  for(const action of ['walk','door','phone','reaction'])for(const x of [-.5,0,.95])for(const z of [0,.9,1]){
    const a=spatialCamera('nah',eye,target,x,z,action),b=spatialCamera('total',eye,target,x,z,action),c=spatialCamera('seitlich',eye,target,x,z,action);
    assert.ok(distance(a.eye,a.target)<distance(b.eye,b.target));
    assert.ok(c.eye[0]>=-2.5&&c.eye[0]<=2.5);
    assert.ok([a,b,c].every(v=>v.eye.every(Number.isFinite)&&v.target.every(Number.isFinite)));
  }
});
test('set geometry is bounded, deterministic and stable across scene order',()=>{
  for(const set of ['industrie','labor']){
    const a=spatialSet(set,' Werkhalle '), b=spatialSet(set,'werkhalle');
    assert.deepEqual(a,b);assert.notDeepEqual(a,spatialSet(set,'Keller'));
    assert.ok(a.length<=16);assert.ok(a.every(p=>p.center[2]-p.size[2]/2>4&&p.center[2]+p.size[2]/2<5));
    assert.ok(a.every(p=>p.center[0]-p.size[0]/2>=-2.8&&p.center[0]+p.size[0]/2<0));
  }
  assert.deepEqual(spatialSet(undefined,'Ort'),[]);
});
