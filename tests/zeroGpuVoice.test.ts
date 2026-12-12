import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRoleJobJournal } from '../src/zero/memory/roleJobJournal.ts';
import { generateQwenGermanTake as generateQwenGermanTakeImpl, prepareQwenCast, qwenRoleLabel, QWEN_ROLE_MODEL } from '../lib/zeroGpuVoice.ts';
import type { NarratorDirection } from '../lib/narratorDirection.ts';

const origin = 'https://qwen-qwen3-tts.hf.space';
const call = origin + '/gradio_api/call/generate_custom_voice';
const waveUrl = origin + '/gradio_api/file=/anon/example.wav';
const params = ['text', 'language', 'speaker', 'instruct', 'model_size'];
const runtime = { stage: 'RUNNING', hardware: { current: 'zero-a10g', requested: 'zero-a10g' } };
const info = { named_endpoints: { '/generate_custom_voice': { parameters: params.map(parameter_name => ({ parameter_name })) } } };
const quota = {status:'available',model:'qwen3tts',requiredGpuSeconds:60,remainingGpuSeconds:300,accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'};

async function generateQwenGermanTake(
  text: string,
  voice: 'Vivian' | 'Ryan',
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  journal?: Parameters<typeof generateQwenGermanTakeImpl>[4],
  performance?: NarratorDirection,
  quotaSnapshot: unknown = quota,
): ReturnType<typeof generateQwenGermanTakeImpl> {
  const proxiedFetch: typeof fetch = async (input, init: RequestInit = {}) => {
    const url = String(input);
    if (url.startsWith('/api/zero-gpu/quota?')) return Response.json(quotaSnapshot);
    if (url === '/api/zero-gpu/provider') {
      assert.equal(init.credentials, 'same-origin');
      assert.equal(new Headers(init.headers).get('authorization'), null);
      const proxy = JSON.parse(String(init.body)) as {
        model: string; target: string; method: string; contentType: string | null; bodyBase64: string | null;
      };
      assert.equal(proxy.model, 'qwen3tts');
      return fetcher(proxy.target, {
        method: proxy.method,
        headers: proxy.contentType ? { 'content-type': proxy.contentType } : undefined,
        body: proxy.bodyBase64 ? Buffer.from(proxy.bodyBase64, 'base64') : undefined,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: init.signal,
      });
    }
    return fetcher(input, init);
  };
  return generateQwenGermanTakeImpl(text, voice, signal, proxiedFetch, journal, performance);
}

function audiblePcmFixture() {
  const pcm = Buffer.alloc(44 + 1920);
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
  for (let offset = 44; offset < pcm.length; offset += 2) {
    pcm.writeInt16LE(offset % 4 === 0 ? 100 : -100, offset);
  }
  return pcm;
}

test('only the confirmed anonymous ZeroGPU runtime receives one German voice request', async () => {
  const pcm = audiblePcmFixture();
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

test('emotional direction is sent as Qwen style instruction without changing voice or dialogue', async () => {
  const responses = [
    Response.json(runtime), Response.json(info), Response.json({ event_id: 'job-directed' }),
    new Response(`event: complete\ndata: ${JSON.stringify([{ url: waveUrl }])}\n\n`),
    new Response(audiblePcmFixture()),
  ];
  await generateQwenGermanTake('Ich vermisse dich.', 'Vivian', undefined, async (_input, init) => {
    if (init?.method === 'POST') {
      const request = JSON.parse(String(init.body));
      assert.deepEqual(request.data, ['Ich vermisse dich.', 'German', 'Vivian', 'Behalte die individuelle Rollenstimme. Spiele die Trauer zurückhaltend, mit natürlichen Pausen und gefühlvoller Betonung. Verständlich sprechen, nicht künstlich langsam.', '0.6B']);
    }
    return responses.shift()!;
  }, undefined, 'actor-sad');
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

test('Qwen does not submit when server quota evidence is paid or insufficient', async () => {
  const responses = [Response.json(runtime), Response.json(info)];
  const trace: string[] = [];
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async input => {
    trace.push(String(input));
    return responses.shift()!;
  }, undefined, undefined, { ...quota, status: 'blocked', reason: 'paid_account', accountType: 'pro-or-team' }),
  /Konto oder Kontingent/);
  assert.deepEqual(trace, [
    'https://huggingface.co/api/spaces/Qwen/Qwen3-TTS/runtime',
    origin + '/gradio_api/info',
  ]);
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
// Different logical recordings must not masquerade as aliases of identical bytes.
const takeWav = (key: string) => 'data:audio/wav;base64,' + Buffer.from(key).toString('base64');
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

test('automatic cast production persists line emotion with a stable assigned voice and reusable take', async () => {
  let project = roleProject([roleScene('s1')]);
  let calls = 0;
  const directed = await prepareQwenCast(project, () => 'Vivian', {
    performanceForTurn: (_scene, turn) => turn.speakerId === 'narrator' ? 'narrator-sad' : 'actor-sad',
    synthesize: async turn => {
      calls++;
      assert.equal(turn.performance, 'actor-sad');
      return wav;
    },
    save: async input => {
      const asset = { ...input, id: 'directed-take', createdAt: '2026-12-08' };
      project = { ...project, assets: [...project.assets, asset] };
      return { asset, project };
    },
  });
  assert.equal(directed.scenes[0].speechTurns?.[0].performance, 'narrator-sad');
  assert.equal(directed.scenes[0].speechTurns?.[1].performance, 'actor-sad');
  assert.equal(directed.scenes[0].speechTurns?.[1].audioAssetId, 'directed-take');
  assert.equal(directed.assets[0].voiceLabel, 'Qwen:Vivian:mara:actor-sad');
  const resumed = await prepareQwenCast(directed, () => 'Ryan', {
    performanceForTurn: (_scene, turn) => turn.speakerId === 'narrator' ? 'narrator-sad' : 'actor-sad',
    synthesize: async () => assert.fail('Directed archived take must be reused.'),
    save: async () => assert.fail(),
  });
  assert.equal(calls, 1);
  assert.equal(resumed.scenes[0].speechTurns?.[1].audioAssetId, 'directed-take');
});

test('a stopped cast keeps completed recordings available for the next run', async () => {
  let project = roleProject([roleScene('s1'), roleScene('s2', 'Ich bin hier.')]);
  let requests = 0;
  const io = {
    synthesize: async () => { requests++; return takeWav('take-' + requests); },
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
  const correct: ProjectAsset = { ...wrong, id: 'correct', url: takeWav('correct'), voiceLabel: qwenRoleLabel('mara', 'Vivian') };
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

test('80-second ensemble resumes both cast and scene archives after quota interruptions', async () => {
  const { prepareFullSceneClips } = await import('../lib/fullSceneClips.ts');
  const { hasActorDialogue } = await import('../lib/cinematicMotion.ts');
  const scenes = Array.from({length: 8}, (_, i): FilmScene => {
    const speakerId = i % 2 ? 'elias' : 'mara';
    const text = 'Gesprochene Zeile ' + (i + 1);
    const base = {...roleScene('s' + i, text), index: i + 1, durationSec: 10, characterIds: [speakerId]};
    return {...base, narrationText: i === 0 ? 'Der Regen wird stärker.' : '', dialogueText: text,
      speechTurns: [...(i === 0 ? [{speakerId: 'narrator', text: 'Der Regen wird stärker.'}] : []), {speakerId, text}]};
  });
  assert.equal(scenes.reduce((n, s) => n + s.durationSec, 0), 80);
  assert.equal(hasActorDialogue(scenes[0]), false);
  assert.ok(scenes.slice(1).every(hasActorDialogue));
  let persisted = roleProject(scenes);
  let requests: string[] = [];
  const io = {
    synthesize: async (turn: NonNullable<FilmScene['speechTurns']>[number], voice: 'Vivian' | 'Ryan') => {
      assert.equal(voice, turn.speakerId === 'mara' ? 'Vivian' : 'Ryan');
      requests.push(turn.text); return takeWav(turn.text);
    },
    save: async (input: Pick<ProjectAsset, 'type' | 'title' | 'url' | 'modelId' | 'sourceText' | 'voiceLabel'>) => {
      const asset = {...input, id: 'take-' + requests.length, createdAt: '2026-12-04'};
      persisted = {...persisted, assets: [...persisted.assets, asset]};
      return {asset, project: persisted};
    },
  };
  const voice = (id: string) => id === 'mara' ? 'Vivian' as const : 'Ryan' as const;
  await assert.rejects(prepareQwenCast(persisted, voice, io, undefined, 3), /Durchlaufs/);
  assert.equal(persisted.assets.length, 3);
  const resumed = await prepareQwenCast(persisted, voice, io);
  assert.equal(requests.length, 8);
  assert.equal(new Set(requests).size, 8);
  assert.equal(resumed.scenes[0].speechTurns![0].speakerId, 'narrator');
  assert.equal(resumed.scenes[0].speechTurns![0].audioAssetId, undefined);
  const clips = new Map<string,string>();
  const requested: string[] = [];
  let paused = true;
  const services = {
    findArchived: async (scene: FilmScene) => clips.get(scene.id),
    generate: async (scene: FilmScene) => {
      if (paused && scene.index === 4) throw Error('Free quota exhausted');
      requested.push(scene.id); return new Blob(['transport fixture'],{type:'video/mp4'});
    },
    measure: async () => 10,
    archive: async (scene: FilmScene) => {const url = '/archive/' + scene.id; clips.set(scene.id,url); return url;},
  };
  await assert.rejects(prepareFullSceneClips(resumed.scenes, services), /quota exhausted/);
  assert.equal(clips.size, 3);
  paused = false;
  const complete = await prepareFullSceneClips(resumed.scenes, services);
  assert.equal(complete.size, 8);
  assert.equal(requested.length, 8);
  assert.equal(new Set(requested).size, 8);
  assert.equal(resumed.scenes.reduce((n,s)=>n+s.durationSec,0),80);
});

test('opted-in Qwen narration archives both narrator and character, and resumes without another inference', async () => {
  let persisted = roleProject([roleScene('s1')]);
  const calls: string[] = [];
  const voice = (id: string) => id === 'narrator' ? 'Ryan' as const : 'Vivian' as const;
  const io = {
    synthesize: async (turn: NonNullable<FilmScene['speechTurns']>[number], v: 'Vivian' | 'Ryan') => {
      assert.equal(v, voice(turn.speakerId)); calls.push(turn.speakerId); return takeWav(turn.speakerId);
    },
    save: async (input: Pick<ProjectAsset, 'type' | 'title' | 'url' | 'modelId' | 'sourceText' | 'voiceLabel'>) => {
      const asset = {...input, id: 'take-' + calls.length, createdAt: '2026-12-04'};
      persisted = {...persisted, assets: [...persisted.assets, asset]};
      return {asset, project: persisted};
    },
  };
  await assert.rejects(prepareQwenCast(persisted, voice, io, undefined, 1, true), /Durchlaufs/);
  assert.deepEqual(calls, ['narrator']);
  const resumed = await prepareQwenCast(persisted, voice, io, undefined, 1, true);
  assert.deepEqual(calls, ['narrator', 'mara']);
  assert.deepEqual(resumed.scenes[0].speechTurns!.map(t=>t.audioAssetId), ['take-1', 'take-2']);
  const complete = await prepareQwenCast(resumed, voice, io, undefined, 0, true);
  assert.deepEqual(calls, ['narrator', 'mara']);
  assert.deepEqual(complete.scenes[0].speechTurns, resumed.scenes[0].speechTurns);
});

test('role labels cannot bypass role validation through missing model metadata', async () => {
  const scene = roleScene('s1');
  scene.speechTurns![1].audioAssetId = 'wrong';
  // @ts-expect-error Intentionally malformed historical asset: model metadata is absent.
  const wrong: ProjectAsset = { id: 'wrong', type: 'audio', title: 'Wrong', url: wav, sourceText: 'Wer ist da?', voiceLabel: qwenRoleLabel('other', 'Ryan'), createdAt: '2026-12-04' };
  const correct: ProjectAsset = { ...wrong, id: 'correct', url: takeWav('correct'), modelId: QWEN_ROLE_MODEL, voiceLabel: qwenRoleLabel('mara', 'Vivian') };
  const result = await prepareQwenCast(roleProject([scene], [wrong, correct]), () => 'Ryan', { synthesize: async () => assert.fail(), save: async () => assert.fail() }, undefined, 0);
  assert.equal(result.scenes[0].speechTurns![1].audioAssetId, 'correct');
});

test('journaled Qwen requests resume accepted jobs by GET and never resubmit ambiguous POSTs', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
  const journal = await createRoleJobJournal('episode', 'mara', 'Hier.', 'Vivian', storage);
  const responses = [Response.json(runtime), Response.json(info), Response.json({ event_id: 'accepted-voice' })];
  const trace: string[] = [];
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async (input, init) => {
    trace.push(String(input));
    if (responses.length) return responses.shift()!;
    throw new Error('connection interrupted after acceptance');
  }, journal), /Netzwerk/);
  assert.deepEqual(journal.read(), { eventId: 'accepted-voice' });
  assert.equal(trace.filter(url => url === call).length, 1);
  const resumed = await createRoleJobJournal('episode', 'mara', 'Hier.', 'Vivian', storage);
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async (input, init) => {
    assert.equal(String(input), call + '/accepted-voice');
    assert.notEqual(init?.method, 'POST');
    return new Response('event: error\ndata: "unknown error"\n\n');
  }, resumed), /unbestätigt/);
  assert.deepEqual(resumed.read(), { eventId: 'accepted-voice' });
  const uncertain = await createRoleJobJournal('episode', 'mara', 'Anderer Satz', 'Vivian', storage);
  uncertain.begin();
  await assert.rejects(generateQwenGermanTake('Anderer Satz', 'Vivian', undefined, async () => assert.fail('no network call for unknown POST'), uncertain), /unbestätigt/);
});

test('Qwen download resumes from a completed result path without touching the result stream or POST', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
  const journal = await createRoleJobJournal('episode-download', 'mara', 'Hier.', 'Vivian', storage);
  const responses = [
    Response.json(runtime), Response.json(info), Response.json({ event_id: 'accepted-voice' }),
    new Response(`event: complete\ndata: ${JSON.stringify([{ url: waveUrl }])}\n\n`),
  ];
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async input => {
    if (responses.length) return responses.shift()!;
    assert.equal(String(input), waveUrl);
    throw new Error('download interrupted');
  }, journal), /Netzwerk/);
  assert.deepEqual(journal.read(), { eventId: 'accepted-voice', resultPath: '/gradio_api/file=/anon/example.wav' });
  const resumed = await createRoleJobJournal('episode-download', 'mara', 'Hier.', 'Vivian', storage);
  const pcm = audiblePcmFixture();
  let downloads = 0;
  const wav = await generateQwenGermanTake('Hier.', 'Vivian', undefined, async (input, init) => {
    assert.equal(String(input), waveUrl);
    assert.notEqual(init?.method, 'POST');
    downloads++;
    return new Response(pcm);
  }, resumed);
  assert.equal(wav.size, pcm.length);
  assert.equal(downloads, 1);
});

test('confirmed Qwen WAV bytes survive restart and reject changed downloads and archives without another POST', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
  const journal = await createRoleJobJournal('episode-byte-proof', 'mara', 'Hier.', 'Vivian', storage);
  journal.begin(); journal.accepted('accepted'); journal.result('/gradio_api/file=/anon/example.wav');
  const pcm = audiblePcmFixture();
  const changed = Buffer.from(pcm); changed.writeInt16LE(150, 44);
  const dataUrl = (b: Buffer) => 'data:audio/wav;base64,' + b.toString('base64');
  const download = (b: Buffer): typeof fetch => async (input, init) => {
    assert.equal(String(input), waveUrl); assert.notEqual(init?.method, 'POST'); return new Response(b);
  };
  await generateQwenGermanTake('Hier.', 'Vivian', undefined, download(pcm), journal);
  const proof = journal.read()?.providerBytes; assert.ok(proof);
  assert.equal(proof.sizeBytes, pcm.length);
  const resumed = await createRoleJobJournal('episode-byte-proof', 'mara', 'Hier.', 'Vivian', storage);
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, download(changed), resumed), /Ergebnisbytes wurden verändert/);
  assert.deepEqual(resumed.read()?.providerBytes, proof);
  assert.throws(() => resumed.clear(), /Ergebnisbytes bleiben erhalten/);
  await resumed.verifyDataUrl(dataUrl(pcm));
  await assert.rejects(resumed.verifyDataUrl(dataUrl(changed)), /Archivbytes stimmen nicht/);
  resumed.archived('take-1');
  assert.deepEqual(resumed.read(), { archived: true, assetId: 'take-1', providerBytes: proof });
  await resumed.verifyDataUrl(dataUrl(pcm));
  await assert.rejects(resumed.verifyDataUrl(dataUrl(changed)), /Archivbytes stimmen nicht/);
});

test('a later ambiguous role archive blocks earlier missing voice requests', async () => {
  const first = roleScene('s1');
  const second = roleScene('s2', 'Ich bin hier.');
  second.speechTurns![1].speakerId = 'elias';
  const asset = (voice: 'Vivian' | 'Ryan'): ProjectAsset => ({
    id: voice, type: 'audio', title: 'Take', url: wav, sourceText: 'Ich bin hier.',
    modelId: QWEN_ROLE_MODEL, voiceLabel: qwenRoleLabel('elias', voice), createdAt: '2026-12-04',
  });
  await assert.rejects(prepareQwenCast(roleProject([first, second], [asset('Vivian'), asset('Ryan')]), () => 'Vivian', {
    synthesize: async () => assert.fail('No synthesis before all role identities are checked'),
    save: async () => assert.fail(),
  }), /Mehrdeutige/);
});

test('a later invalid missing line stops automatic cast synthesis before submission', async () => {
  const first = roleScene('s1');
  const second = roleScene('s2', 'x'.repeat(421));
  await assert.rejects(prepareQwenCast(roleProject([first, second]), () => 'Vivian', {
    synthesize: async () => assert.fail('No synthesis before all missing lines fit the adapter'),
    save: async () => assert.fail(),
  }), /420 Zeichen/);
});

for (const [label, result, released] of [
  ['quota', [null, 'Error: ZeroGPU quota exceeded'], true],
  ['busy', [null, 'Error: Queue is full'], true],
  ['unknown', [null, 'Error: CUDA failure'], false],
  ['unclassified', [null, 'No audio'], false],
  ['ambiguous', [null, 'Error: ZeroGPU quota exceeded', 'unexpected'], false],
] as const) {
  test(`Qwen completed application failure: ${label}`, async () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); } };
    const journal = await createRoleJobJournal('episode-error', 'mara', 'Hier.', 'Vivian', storage);
    journal.begin();
    journal.accepted('accepted-voice');
    const trace: string[] = [];
    await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async (input, init) => {
      assert.notEqual(init?.method, 'POST');
      trace.push(String(input));
      return new Response(`event: complete\ndata: ${JSON.stringify(result)}\n\n`);
    }, journal), released ? /Kontingent|Auslastungsgrenze/ : /unbestätigt|keine Sprachaufnahme/);
    assert.deepEqual(trace, [call + '/accepted-voice']);
    assert.deepEqual(journal.read(), released ? undefined : { eventId: 'accepted-voice' });
  });
}

test('server-side quota pause releases only a never-submitted role and permits one later explicit take', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const journal = await createRoleJobJournal('episode-quota-race', 'mara', 'Hier.', 'Vivian', storage);
  let attempts = 0;
  const responses = [Response.json(runtime), Response.json(info)];
  await assert.rejects(generateQwenGermanTake('Hier.', 'Vivian', undefined, async (input, init) => {
    if (init?.method === 'POST') {
      attempts++;
      assert.equal(String(input), call);
      return new Response(null, { status: 403, headers: { 'x-zero-gpu-pre-submission-rejection': 'unverified' } });
    }
    return responses.shift()!;
  }, journal), /Kontingent/);
  assert.equal(attempts, 1);
  assert.equal(journal.read(), undefined);
  const resumed = await createRoleJobJournal('episode-quota-race', 'mara', 'Hier.', 'Vivian', storage);
  const next = [Response.json(runtime), Response.json(info), Response.json({ event_id: 'after-reset' }), new Response(`event: complete\ndata: ${JSON.stringify([{ url: waveUrl }])}\n\n`), new Response(audiblePcmFixture())];
  const result = await generateQwenGermanTake('Hier.', 'Vivian', undefined, async (_input, init) => {
    if (init?.method === 'POST') attempts++;
    return next.shift()!;
  }, resumed);
  assert.equal(result.size, audiblePcmFixture().length);
  assert.equal(attempts, 2);
  assert.equal(resumed.read()?.eventId, 'after-reset');
});
