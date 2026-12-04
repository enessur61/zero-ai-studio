import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateQwenGermanTake } from '../lib/zeroGpuVoice.ts';

const origin = 'https://qwen-qwen3-tts.hf.space';
const call = origin + '/gradio_api/call/generate_custom_voice';
const waveUrl = origin + '/gradio_api/file=/anon/example.wav';
const params = ['text', 'language', 'speaker', 'instruct', 'model_size'];
const runtime = { stage: 'RUNNING', hardware: { current: 'zero-a10g', requested: 'zero-a10g' } };
const info = { named_endpoints: { '/generate_custom_voice': { parameters: params.map(parameter_name => ({ parameter_name })) } } };

test('only the confirmed anonymous ZeroGPU runtime receives one German voice request', async () => {
  const pcm = Buffer.alloc(44 + 960);
  pcm.write('RIFF', 0);
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(24000, 24);
  pcm.writeUInt32LE(48000, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36);
  pcm.writeUInt32LE(pcm.length - 44, 40);
  pcm.writeInt16LE(100, 46);
  const responses = [
    Response.json(runtime),
    Response.json(info),
    Response.json({ event_id: 'job-42' }),
    new Response(`event: complete\ndata: ${JSON.stringify([{ url: waveUrl }])}\n\n`),
    new Response(pcm),
  ];
  const trace: string[] = [];
  const voice = await generateQwenGermanTake('Das Licht ist noch an.', 'Ryan', undefined, async (input, init) => {
    const url = String(input);
    trace.push(url);
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'error');
    if (init?.method === 'POST') {
      assert.equal(url, call);
      assert.deepEqual(JSON.parse(String(init.body)), { data: ['Das Licht ist noch an.', 'German', 'Ryan', '', '0.6B'] });
    }
    return responses.shift()!;
  });
  assert.equal(voice.type, 'audio/wav');
  assert.equal(voice.size, pcm.length);
  assert.deepEqual(trace, [
    'https://huggingface.co/api/spaces/Qwen/Qwen3-TTS/runtime', origin + '/gradio_api/info', call, call + '/job-42', waveUrl,
  ]);
});

test('metered hardware and a third-party WAV URL are both rejected', async () => {
  let count = 0;
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async () => {
    count++;
    return Response.json({ ...runtime, hardware: { ...runtime.hardware, current: 'a100-large' } });
  }), /ZeroGPU-Betrieb nicht bestätigt/);
  assert.equal(count, 1);
  const responses = [
    Response.json(runtime), Response.json(info), Response.json({ event_id: 'job-43' }),
    new Response('event: complete\ndata: [{"url":"https://other.invalid/gradio_api/file=audio.wav"}]\n\n'),
  ];
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async () => responses.shift()!), /unerwartete Audioquelle/);
  assert.equal(responses.length, 0);
});
