import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { copyFile, access } from 'node:fs/promises';
import { withCpuMp4Export, cpuMp4Available } from '../server/cpuMp4Export.ts';
import { CPU_MP4_MAX_INPUT_BYTES, cpuMp4Duration } from '../lib/cpuMp4ExportPolicy.ts';

const [source, destination] = process.argv.slice(2);
assert.ok(source && destination, 'Provide real pilot WebM and local output file paths.');
assert.equal(cpuMp4Duration(80), 80);
assert.throws(() => cpuMp4Duration(120.01), RangeError);
assert.equal(CPU_MP4_MAX_INPUT_BYTES, 32 * 1024 * 1024);
assert.equal(await cpuMp4Available(), process.env.ZERO_CPU_MP4_EXPORT === '1');
let tempFile;
const start = Date.now();
const result = await withCpuMp4Export(createReadStream(source), 80, true, new AbortController().signal, async (file, size) => {
  tempFile = file;
  await copyFile(file, destination);
  return { size, seconds: (Date.now() - start) / 1000 };
});
await assert.rejects(access(tempFile), { code: 'ENOENT' });
console.log(JSON.stringify(result));
