import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateQwenGermanTake, prepareQwenCast, qwenRoleLabel, QWEN_ROLE_MODEL } from '../lib/zeroGpuVoice.ts';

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


import type { FilmScene, ProjectAsset } from '../src/types/zero.ts';
const roleScene = (id: string, text = 'Wer ist da?'): FilmScene => ({
  id, index: 1, title: id, location: 'Flur', timeOfDay: 'Nacht', durationSec: 8, cameraMovement: 'Statisch',
  characterIds: ['mara'], narrationText: 'Es regnet.', dialogueText: text, subtitleText: text, soundCue: 'Regen',
  imagePrompt: 'Flur', videoPrompt: '', status: 'Entwurf', speechTurns: [
    { speakerId: 'narrator', text: 'Es regnet.' }, { speakerId: 'mara', text },
  ], audioDataUrl: 'data:audio/wav;base64,b2xk', voiceover: { modelId: 'alt', sourceText: 'alt' },
});
const wav = 'data:audio/wav;base64,YQ==';
const roleProject = (scenes: FilmScene[], assets: ProjectAsset[] = []) => ({ id: 'episode', version: 1, scenes, assets });

test('automatic character takes are archived and reused without changing the narrator', async () => {
  let project = roleProject([roleScene('s1'), roleScene('s2')]);
  let calls = 0;
  const output = await prepareQwenCast(project, () => 'Vivian', {
    synthesize: async (turn, voice) => { calls++; assert.equal(turn.speakerId, 'mara'); assert.equal(voice, 'Vivian'); return wav; },
    save: async input => {
      const asset = { ...input, id: 'take1', createdAt: '2026-12-04' };
      project = { ...project, assets: [asset] };
      return { asset, project };
    },
  });
  assert.equal(calls, 1);
  assert.equal(output.scenes[0].speechTurns?.[0].audioAssetId, undefined);
  assert.equal(output.scenes[0].speechTurns?.[1].audioAssetId, 'take1');
  assert.equal(output.scenes[1].speechTurns?.[1].audioAssetId, 'take1');
  assert.equal(output.scenes[0].audioDataUrl, undefined);
  assert.equal(output.scenes[0].voiceover, undefined);
  assert.equal(project.scenes[0].speechTurns?.[1].audioAssetId, undefined);
  const resumed = await prepareQwenCast(project, () => 'Ryan', {
    synthesize: async () => assert.fail('Archived take must be reused.'),
    save: async () => assert.fail(),
  });
  assert.equal(resumed.scenes[0].speechTurns?.[1].audioAssetId, 'take1');
});

test('a stopped cast keeps completed recordings available for the next run', async () => {
  let project = roleProject([roleScene('s1'), roleScene('s2', 'Ich bin hier.')]);
  let requests = 0;
  const io = {
    synthesize: async () => { requests++; return wav; },
    save: async (input: Pick<ProjectAsset, 'type' | 'title' | 'url' | 'modelId' | 'sourceText' | 'voiceLabel'>) => {
      const asset = { ...input, id: 'take' + requests, createdAt: '2026-12-04' };
      project = { ...project, assets: [...project.assets, asset] };
      return { asset, project };
    },
  };
  await assert.rejects(prepareQwenCast(project, () => 'Ryan', io, undefined, 1), /Durchlaufs/);
  assert.equal(requests, 1);
  assert.equal(project.assets.length, 1);
  const resumed = await prepareQwenCast(project, () => 'Vivian', io);
  assert.equal(requests, 2);
  assert.equal(resumed.assets[1].voiceLabel, qwenRoleLabel('mara', 'Ryan'));
  assert.equal(resumed.scenes[1].speechTurns?.[1].audioAssetId, 'take2');
});

test('concurrent script edits prevent any further Qwen request', async () => {
  const project = roleProject([roleScene('s1'), roleScene('s2', 'Anderer Text')]);
  let calls = 0;
  await assert.rejects(prepareQwenCast(project, () => 'Vivian', {
    synthesize: async () => { calls++; return wav; },
    save: async input => {
      const asset = { ...input, id: 'take', createdAt: '2026-12-04' };
      return { asset, project: { ...project, scenes: [roleScene('s1', 'Geändert')], assets: [asset] } };
    },
  }), /zwischenzeitlich/);
  assert.equal(calls, 1);
});

test('other speaker and conflicting voice archives never silently replace a role', async () => {
  const asset = (speaker: string, voice: 'Vivian' | 'Ryan'): ProjectAsset => ({
    id: speaker + voice, type: 'audio', title: 'Take', url: wav, sourceText: 'Wer ist da?', modelId: QWEN_ROLE_MODEL,
    voiceLabel: qwenRoleLabel(speaker, voice), createdAt: '2026-12-04',
  });
  const io = { synthesize: async () => assert.fail(), save: async () => assert.fail() };
  await assert.rejects(prepareQwenCast(roleProject([roleScene('s1')], [asset('other', 'Vivian')]), () => 'Vivian', io, undefined, 0), /Durchlaufs/);
  await assert.rejects(prepareQwenCast(roleProject([roleScene('s1')], [asset('mara', 'Vivian'), asset('mara', 'Ryan')]), () => 'Vivian', io), /Mehrdeutige/);
});

test('resume repairs a linked Qwen recording from a different role without regenerating valid archived speech', async () => {
  const scene = roleScene('s1');
  scene.speechTurns![1].audioAssetId = 'wrong';
  const wrong: ProjectAsset = { id: 'wrong', type: 'audio', title: 'Wrong role', url: wav, sourceText: 'Wer ist da?', modelId: QWEN_ROLE_MODEL, voiceLabel: qwenRoleLabel('other', 'Ryan'), createdAt: '2026-12-04' };
  const correct: ProjectAsset = { ...wrong, id: 'correct', voiceLabel: qwenRoleLabel('mara', 'Vivian') };
  const project = roleProject([scene], [wrong, correct]);
  const result = await prepareQwenCast(project, () => 'Ryan', {
    synthesize: async () => assert.fail('Exact saved role take must be reused'),
    save: async () => assert.fail('No new recording is needed'),
  }, undefined, 0);
  assert.equal(result.scenes[0].speechTurns![1].audioAssetId, 'correct');
  assert.equal(result.scenes[0].audioDataUrl, undefined);
  assert.equal(scene.speechTurns![1].audioAssetId, 'wrong');
  assert.equal(result.assets.length, 2);
});
