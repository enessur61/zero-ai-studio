import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { openAsBlob } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { handleCpuMp4Upload } from '../server/cpuMp4Http.ts';
import { cpuMp4Available } from '../server/cpuMp4Export.ts';
import { cpuMp4Ready, convertRecordedWebmOnOwnServer } from '../lib/cpuMp4Client.ts';
import { inspectMp4Tracks } from '../lib/mp4Tracks.ts';
import { assertMp4TimelineMatches, inspectMp4Timeline } from '../lib/mp4Timeline.ts';

// Real local HTTP transport and the actual pilot. No production service or provider.
const [source, destination] = process.argv.slice(2);
assert.ok(source && destination);
const originalFetch = globalThis.fetch;
const originalFlag = process.env.ZERO_CPU_MP4_EXPORT;
const server = createServer(async (req, res) => {
  if (req.url === '/api/video/export/cpu/status') {
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({available: await cpuMp4Available()}));
  } else if (req.url === '/api/video/export/cpu') {
    await handleCpuMp4Upload(req,res,req.headers['x-test-authorized']==='1');
  } else { res.writeHead(404); res.end(); }
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const signal = new AbortController().signal;
const blob = await openAsBlob(source,{type:'video/webm'});
try {
  globalThis.fetch = (url, init) => originalFetch(new URL(url,origin),{...init,headers:{...init?.headers,'X-Test-Authorized':'1'}});
  delete process.env.ZERO_CPU_MP4_EXPORT;
  assert.equal(await cpuMp4Ready(signal),false);
  process.env.ZERO_CPU_MP4_EXPORT='1';
  assert.equal(await cpuMp4Ready(signal),true);
  const denied=await originalFetch(origin+'/api/video/export/cpu',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Zero-Duration':'80','X-Zero-Audio':'1'},body:blob.slice(0,4)});
  assert.equal(denied.status,403);
  const mp4=await convertRecordedWebmOnOwnServer(blob,80,true,signal);
  const tracks=await inspectMp4Tracks(mp4);
  assert.ok(tracks.hasVideoSamples&&tracks.hasAudioSamples);
  const timeline=await inspectMp4Timeline(mp4);
  assertMp4TimelineMatches(timeline,80,true);
  await pipeline(Readable.fromWeb(mp4.stream()),createWriteStream(destination));
  console.log(JSON.stringify({httpRoundTrip:true,bytes:mp4.size,videoFrames:tracks.videoSampleCount,avEndDeltaSec:timeline.avEndDeltaSec}));
} finally {
  globalThis.fetch=originalFetch;
  if(originalFlag===undefined)delete process.env.ZERO_CPU_MP4_EXPORT;else process.env.ZERO_CPU_MP4_EXPORT=originalFlag;
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
