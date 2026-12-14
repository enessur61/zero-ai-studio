import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { crc32 } from '../server/zipExporter.ts';
import { admitStudioEdit } from '../server/studioEditAdmission.ts';
import { PCM_EDITOR, CANVAS_EDITOR, readStudioEditReceipt } from '../lib/studioEditReceipt.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';

const earlier = '2026-12-14T12:00:00.001Z', now = '2026-12-14T12:00:00.002Z';
const project = { id: 'target', ownerId: 'owner', version: 3, updatedAt: earlier, assets: [] } as unknown as StudioProject;
const revision = { expectedVersion: 3, expectedUpdatedAt: earlier };
function chunk(name: string, value: Buffer) {
  const b = Buffer.alloc(value.length + 12);
  b.writeUInt32BE(value.length);
  b.write(name, 4);
  value.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
  return b;
}
const pcm = async () => {
  const blob = audioBufferToWavBlob({length: 800, sampleRate: 8000, numberOfChannels: 1,
    getChannelData: () => Float32Array.from({ length: 800 }, (_, n) => .2 * Math.sin(n * .1))});
  return 'data:audio/wav;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
};
const png = (raw = [0, 10, 20, 30, 127], size = 1, tail = Buffer.alloc(0)) => {
  const header = Buffer.from([0,0,0,1, 0,0,0,1, 8,6,0,0,0]);
  header.writeUInt32BE(size);
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',header),
    chunk('IDAT', Buffer.concat([deflateSync(Buffer.from(raw)),tail])), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + bytes.toString('base64');
};
const image: ProjectAsset = {id:'a', modelId:CANVAS_EDITOR, type:'image', url:png(), title:'Edit', createdAt:now};
const saved = { ...project, updatedAt: now, assets: [image] };

test('only an exact local copy can be acknowledged without writing again, including after a lost response', () => {
  assert.deepEqual(admitStudioEdit(project, image, revision), {status:200,existing:undefined});
  assert.deepEqual(admitStudioEdit(saved, image, revision), {status:200,existing:image});
  assert.equal(admitStudioEdit(saved, {...image,title:'another'}, revision)?.status,409);
  assert.equal(admitStudioEdit(saved, {...image,url:png([0,0,0,0,0])}, revision)?.status,409);
  for (const other of [{}, {expectedVersion:3}, {...revision,expectedVersion:2},
      {...revision,expectedUpdatedAt:'2026-12-15'}, {...revision,directorRole:{}}]) {
    assert.equal(admitStudioEdit(saved, image, other)?.status,409);
  }
  assert.equal(admitStudioEdit(saved, {...image,modelId:'film-director'}, revision),undefined);
});

test('wrong alpha payload size, invalid filter, excess pixels, CRC failure and extra stream data are rejected', () => {
  const broken = Buffer.from(image.url.split(',')[1],'base64');
  broken[31] ^= 128;
  for (const url of [png([0,1,2]),png([5,1,2,3,4]),png([0,1,2,3,4,5]),png(undefined,2049),
      png(undefined,1,Buffer.from([1])), 'data:image/png;base64,' + broken.toString('base64'),
      'data:image/png;base64,iVBORw0KGgo=', image.url.replace('png','jpeg'), 'https://example.invalid/a.png']) {
    assert.equal(admitStudioEdit(project, {...image,url}, revision)?.status,400);
  }
});

test('editor WAV must be exact canonical PCM with a matching duration, no role identity or clipping', async () => {
  const audio: ProjectAsset = {...image,type:'audio',modelId:PCM_EDITOR, durationSec:.1, url:await pcm()};
  const request = {...revision,durationSec:.1};
  assert.equal(admitStudioEdit(project, audio, request)?.status,200);
  assert.equal(admitStudioEdit(project, audio, {...request,durationSec:.15})?.status,400);
  const bytes = Buffer.from(audio.url.split(',')[1], 'base64');
  bytes.writeInt16LE(32767,44);
  for (const change of [{url:'data:audio/wav;base64,UkZGRg=='},{voiceLabel:'test'},{sourceText:'voice'},
      {url:'data:audio/wav;base64,'+bytes.toString('base64')},{durationSec:61},{type:'music' as const}]) {
    assert.equal(admitStudioEdit(project, {...audio,...change}, request)?.status,400);
  }
});

test('acknowledgment is scoped to the owner, project revision and the single matching stored edit', () => {
  const ack = {project:saved,asset:image,reused:false};
  assert.ok(readStudioEditReceipt(ack,project,image));
  assert.ok(readStudioEditReceipt({...ack,reused:true},saved,image));
  assert.equal(readStudioEditReceipt(ack,saved,image),undefined);
  for (const change of [{ownerId:'other'}, {id:'other'}, {version:4}, {updatedAt:earlier}, {assets:[]},
    {assets:[image,image]}, {assets:[{...image,url:'wrong'}]}, {assets:[{...image,voiceLabel:'voice'}]}]) {
    assert.equal(readStudioEditReceipt({...ack,project:{...saved,...change}},project,image),undefined);
  }
  assert.equal(readStudioEditReceipt({...ack,reused:undefined},project,image),undefined);
});
