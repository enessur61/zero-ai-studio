// Node --import tsx. Evaluate the shipping CPU implementation, including
// rounded coefficients, on the separate held-out rays written by learn.py.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {coastalModel} from '../../../src/zero/studio/coastalLight.ts';

const raw=await readFile(process.argv[2]);
const n=16384;
assert.equal(raw.byteLength,18*4*n);
const data=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
const {input,predict}=coastalModel();
let pos=0,absolute=0,squared=0;
const errors=[];
function next(){
  const value=data.getFloat32(pos,true);
  pos+=4;
  assert.ok(Number.isFinite(value));
  return value;
}
for(let i=0;i<n;i++) {
  for(let j=0;j<input.length;j++)input[j]=next();
  const actual=predict();
  for(const x of actual) {
    const expected=next();
    const error=Math.abs(expected-x);
    assert.ok(x>=0&&x<=1);
    errors.push(error*255);
    absolute+=error;
    squared+=error*error;
  }
}
errors.sort((a,b)=>a-b);
const mean=255*absolute/errors.length;
const p95=errors[Math.floor(errors.length*.95)];
const psnr=-10*Math.log10(squared/errors.length);
console.log(JSON.stringify({rays:n,channels:errors.length,mean,p95,psnr}));
assert.ok(mean<2.8 && p95<8 && psnr>36);
