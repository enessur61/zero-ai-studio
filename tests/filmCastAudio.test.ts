import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { renderFilmCast, castGapSeconds } from '../lib/filmCastAudio.ts';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, readSpeechTurns, sceneSpeechText } from '../lib/sceneSpeech.ts';
import type { ProjectAsset } from '../src/types/zero.ts';

const recorded: ProjectAsset = { id: 'mara-take', type: 'audio', title: 'Mara', url: 'clip:mara', modelId: 'Aufnahme', createdAt: '2026-01-01' };
const turns = [{ speakerId: 'narrator', text: 'Es regnet.' }, { speakerId: 'mara', text: 'Wer ist da?', audioAssetId: recorded.id }];

test('casts never reuse a single narrator recording or an old role assignment', () => {
  const narrationText = 'Alt';
  const audioDataUrl = 'data:audio/wav;base64,YQ==';
  const sourceText = sceneSpeechText({ speechTurns: turns });
  assert.equal(sourceText, 'Es regnet. Wer ist da?');
  const scene = { narrationText, speechTurns: turns, audioDataUrl, voiceover: {
    modelId: CAST_VOICE_MODEL, sourceText, castSignature: castSpeechSignature(turns),
  } };
  assert.equal(assignMatchingVoiceAssets([scene], [], 'piper').scenes[0].audioDataUrl, audioDataUrl);
  const reassigned = { ...scene, speechTurns: turns.map(turn => ({ ...turn, audioAssetId: 'different' })) };
  assert.equal(assignMatchingVoiceAssets([reassigned], [], 'piper').scenes[0].audioDataUrl, undefined);
  assert.equal(readSpeechTurns([{ speakerId: 'bad role', text: 'Satz' }]), undefined);
  const recast = turns.map(turn => ({ ...turn, geminiVoice: 'Kore' as const }));
  assert.notEqual(castSpeechSignature(turns), castSpeechSignature(recast));
  assert.deepEqual(readSpeechTurns(recast), recast);
  assert.equal(readSpeechTurns([{ speakerId: 'narrator', text: 'Satz', geminiVoice: 'unknown' }]), undefined);
});

test('missing character takes stop the mix before the narrator is called', async () => {
  await assert.rejects(renderFilmCast(turns, [], { sampleRate: 8000, createBuffer: () => assert.fail() },
    async () => assert.fail(), async () => assert.fail('Ein fehlender Figurentake muss vor Synthese auffallen.'), id => id), /mara/);
});

test('a scene mixes a narrator and a character take in script order with a short gap', async () => {
  const sampleRate = 8000;
  let output: Float32Array | undefined;
  const makeBuffer = (tone?: number): AudioBuffer => {
    const samples = Float32Array.from({ length: 800 }, (_, index) => tone ? Math.sin(index * tone) * 0.2 : 0);
    return { sampleRate, length: samples.length, numberOfChannels: 1, duration: samples.length / sampleRate, getChannelData: () => samples } as AudioBuffer;
  };
  const expected = [makeBuffer(0.17), makeBuffer(0.32)];
  const calls: string[] = [];
  const original = globalThis.FileReader;
  globalThis.FileReader = class {
    result = 'data:audio/wav;base64,YQ==';
    onload: (() => void) | null = null;
    readAsDataURL(blob: Blob) {
      assert.equal(blob.type, 'audio/wav');
      assert.equal(blob.size, 44 + 2880 * 2);
      this.onload?.();
    }
  } as unknown as typeof FileReader;
  try {
    const result = await renderFilmCast(turns, [recorded], {
      sampleRate, createBuffer: (_channels, length) => {
        output = new Float32Array(length);
        return { sampleRate, length, numberOfChannels: 1, getChannelData: () => output } as AudioBuffer;
      },
    }, async url => {
      calls.push(url);
      return url === 'clip:narrator' ? expected[0] : expected[1];
    }, async text => { assert.equal(text, turns[0].text); return 'clip:narrator'; }, id => id);
    assert.deepEqual(calls, ['clip:mara', 'clip:narrator']);
    assert.equal(result.modelUsed, CAST_VOICE_MODEL);
    assert.deepEqual(output!.subarray(40, 760), expected[0].getChannelData(0).subarray(40, 760));
    assert.equal(Math.abs(output![799]), 0);
    assert.ok(output!.subarray(800, 2080).every(sample => sample === 0));
    assert.equal(Math.abs(output![2080]), 0);
    assert.deepEqual(output!.subarray(2120, 2840), expected[1].getChannelData(0).subarray(40, 760));
    const cloudTurns = [{ ...turns[0], geminiVoice: 'Charon' as const }, { ...turns[1], audioAssetId: undefined, geminiVoice: 'Kore' as const }];
    const requested: unknown[] = [];
    await renderFilmCast(cloudTurns, [], {
      sampleRate, createBuffer: (_channels, length) => {
        output = new Float32Array(length);
        return { sampleRate, length, numberOfChannels: 1, getChannelData: () => output } as AudioBuffer;
      },
    }, async url => url === 'clip:narrator' ? expected[0] : expected[1],
    async () => assert.fail('Ein Gemini-Dialog darf nicht zur lokalen Erzählerstimme wechseln.'), id => id, undefined,
    async (text, voice, _signal, speakerId) => {
      requested.push([text, voice, speakerId]);
      return voice === 'Charon' ? 'clip:narrator' : 'clip:mara';
    });
    assert.deepEqual(requested, [['Es regnet.', 'Charon', 'narrator'], ['Wer ist da?', 'Kore', 'mara']]);
    assert.deepEqual(output!.subarray(40, 760), expected[0].getChannelData(0).subarray(40, 760));
    assert.equal(Math.abs(output![799]), 0);
    assert.equal(Math.abs(output![2080]), 0);
    assert.deepEqual(output!.subarray(2120, 2840), expected[1].getChannelData(0).subarray(40, 760));
  } finally { globalThis.FileReader = original; }
});

test('role transitions stay short and respect question punctuation', () => {
  const speaker = { speakerId: 'mara', text: 'Hallo?' };
  assert.equal(castGapSeconds(speaker, { speakerId: 'mara', text: 'Ich bin hier.' }), 0.12);
  assert.equal(castGapSeconds(speaker, { speakerId: 'elias', text: 'Ja.' }), 0.22);
  assert.equal(castGapSeconds({ ...speaker, text: 'Geh.' }, { speakerId: 'elias', text: 'Gut.' }), 0.16);
  assert.equal(castGapSeconds({ ...speaker, text: 'Warte…' }, { speakerId: 'elias', text: 'Ja.' }, 'actor-quiet'), 0.25);
  assert.equal(castGapSeconds({ ...speaker, text: 'Warte?' }, { speakerId: 'elias', text: 'Ja.' }, 'actor-urgent'), 0.2);
});

test('authored emotion shapes both cast mix profiles and their persisted speaker clocks', async () => {
  const sampleRate = 8000, turns = [
    { speakerId: 'mara', text: 'Bleib.', geminiVoice: 'Kore' as const, performance: 'actor-quiet' as const },
    { speakerId: 'elias', text: 'Warte?', geminiVoice: 'Charon' as const },
  ];
  const clips = new Map(turns.map(turn => [turn.speakerId, Float32Array.from({ length: 800 }, (_, i) => Math.sin(i * 0.2) * 0.2)]));
  const original = globalThis.FileReader;
  globalThis.FileReader = class {
    result = 'data:audio/wav;base64,YQ==';
    onload: (() => void) | null = null;
    readAsDataURL(blob: Blob) {
      this.onload?.();
    }
  } as unknown as typeof FileReader;
  try {
    for (const [compact, expectedLength, expectedGap] of [[false, 3120, 1520], [true, 2640, 1040]] as const) {
      let output: Float32Array | undefined;
      const result = await renderFilmCast(turns, [], {
        sampleRate, createBuffer: (_channels, length) => {
          output = new Float32Array(length);
          return { sampleRate, length, numberOfChannels: 1, getChannelData: () => output } as AudioBuffer;
        },
      }, async url => {
        const speakerId = url.slice('clip:'.length);
        const samples = clips.get(speakerId)!;
        return { sampleRate, length: samples.length, numberOfChannels: 1, duration: 0.1, getChannelData: () => samples } as AudioBuffer;
      }, async () => assert.fail('Explizite Rollen verwenden keinen freien Sprecher-Fallback.'), id => id, undefined,
      async (_text, _voice, _signal, speakerId) => `clip:${speakerId}`, false,
      undefined, false, compact);
      assert.equal(output?.length, expectedLength);
      assert.equal(result.castTimeline?.spans[1].startSample, 800 + expectedGap);
    }
  } finally { globalThis.FileReader = original; }
});

test('wrong archived role is rejected before narrator synthesis or decoding', async () => {
  const wrong = { ...recorded, modelId: 'Qwen3-TTS 0.6B ZeroGPU', sourceText: turns[1].text, voiceLabel: 'Qwen:Vivian:elias', url: 'data:audio/wav;base64,YQ==' };
  await assert.rejects(renderFilmCast(turns, [wrong], { sampleRate: 8000, createBuffer: () => assert.fail() },
    async () => assert.fail('wrong recording must not be decoded'), async () => assert.fail('no new synthesis'), id => id), /passt nicht zur Rolle/);
});


test('a broken archived recording stops missing narrator synthesis before any new request', async () => {
  const sampleRate = 8000;
  const samples = new Float32Array(800);
  const silent = { sampleRate, length: samples.length, numberOfChannels: 1, duration: 0.1, getChannelData: () => samples } as AudioBuffer;
  const context = { sampleRate, createBuffer: () => assert.fail('No mix for invalid archive') };
  const narrate = async () => assert.fail('No new voice request before archive validation');
  await assert.rejects(renderFilmCast(turns, [recorded], context, async () => silent, narrate, id => id), /stumme Aufnahme/);
  await assert.rejects(renderFilmCast(turns, [recorded], context, async () => { throw Error('Archiv offline'); }, narrate, id => id), /Archiv offline/);
});

test('cancellation during archived decoding prevents further decoding or synthesis', async () => {
  const controller = new AbortController();
  const context = { sampleRate: 8000, createBuffer: () => assert.fail() };
  await assert.rejects(renderFilmCast(turns, [recorded], context, async () => {
    controller.abort();
    return {} as AudioBuffer;
  }, async () => assert.fail('No new synthesis after abort'), id => id, controller.signal), { name: 'AbortError' });
});

test('WAV serializer reads each channel once and preserves PCM16 interleaving', async () => {
  const pcm = [Float32Array.of(0, 0.5, -1), Float32Array.of(1, -0.5, 0)];
  const calls: number[] = [];
  const buffer = { numberOfChannels: 2, sampleRate: 24000, length: 3, getChannelData: (ch: number) => { calls.push(ch); return pcm[ch]; } } as AudioBuffer;
  const wav = await audioBufferToWavBlob(buffer).arrayBuffer();
  const view = new DataView(wav);
  assert.deepEqual(calls, [0, 1]);
  assert.equal(wav.byteLength, 56);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint32(40, true), 12);
  assert.deepEqual(Array.from({ length: 6 }, (_, index) => view.getInt16(44 + 2 * index, true)), [0, 32767, 16383, -16384, -32768, 0]);
  pcm[1][2] = NaN;
  assert.throws(() => audioBufferToWavBlob(buffer), /PCM-Werte/);
  pcm[1] = Float32Array.of(0);
  assert.throws(() => audioBufferToWavBlob(buffer), /Kanaldaten/);
});

async function captureArchivedMix(channels: Float32Array[], repetitions = 1) {
  const sampleRate = 8000;
  const input = { sampleRate, length: channels[0].length, numberOfChannels: channels.length,
    duration: channels[0].length / sampleRate, getChannelData: (i: number) => channels[i] } as AudioBuffer;
  let output: Float32Array | undefined;
  let decodes = 0;
  const original = globalThis.FileReader;
  globalThis.FileReader = class {
    result = 'data:audio/wav;base64,YQ==';
    onload: (() => void) | null = null;
    readAsDataURL(blob: Blob) { assert.equal(blob.type, 'audio/wav'); this.onload?.(); }
  } as unknown as typeof FileReader;
  try {
    await renderFilmCast(Array.from({ length: repetitions }, () => turns[1]), [recorded], {
      sampleRate, createBuffer: (_channels, length) => {
        output = new Float32Array(length);
        return { sampleRate, length, numberOfChannels: 1, getChannelData: () => output } as AudioBuffer;
      },
    }, async () => { decodes++; return input; }, async () => assert.fail('archived take must not synthesize'), id => id);
    return { output: output!, decodes };
  } finally { globalThis.FileReader = original; }
}

test('isolated full-scale impulses on an unused stereo channel never replace sustained speech', async () => {
  const clicks = new Float32Array(800);
  clicks[250] = -1; clicks[500] = 1;
  const spoken = Float32Array.from({ length: 800 }, (_, i) => Math.sin(i * 0.21) * 0.15);
  for (const channels of [[clicks, spoken], [spoken, clicks]]) {
    const { output } = await captureArchivedMix(channels);
    assert.deepEqual(output.subarray(40, 760), spoken.subarray(40, 760));
  }
  assert.equal(clicks[250], -1, 'source recording remains untouched');
});

test('channel selection favors sustained speech energy rather than a brief louder burst', async () => {
  const burst = new Float32Array(800);
  for (let i = 250; i < 430; i++) burst[i] = Math.sin(i * 0.33) * 0.28;
  const spoken = Float32Array.from({ length: 800 }, (_, i) => Math.sin(i * 0.21) * 0.20);
  const { output } = await captureArchivedMix([burst, spoken]);
  assert.deepEqual(output.subarray(40, 760), spoken.subarray(40, 760));
});

test('repeated explicit takes reuse decoded PCM but keep each authored turn and gap', async () => {
  const spoken = Float32Array.from({ length: 800 }, (_, i) => Math.sin(i * 0.21) * 0.15);
  const { output, decodes } = await captureArchivedMix([spoken], 2);
  assert.equal(decodes, 1);
  assert.equal(output.length, 2560);
  assert.deepEqual(output.subarray(40, 760), spoken.subarray(40, 760));
  assert.ok(output.subarray(800, 1760).every(sample => sample === 0));
  assert.deepEqual(output.subarray(1800, 2520), spoken.subarray(40, 760));
});

test('trimmed speech boundaries follow the selected channel, not noise on unused channels', async () => {
  const selected = new Float32Array(8000);
  for (let i = 1600; i < 4800; i++) selected[i] = Math.sin(i * 0.21) * 0.2;
  const noise = new Float32Array(8000);
  for (let i = 80; i < 400; i++) noise[i] = Math.sin(i * 0.33) * 0.1;
  for (let i = 7440; i < 7920; i++) noise[i] = Math.sin(i * 0.33) * 0.1;
  const mono = await captureArchivedMix([selected]);
  const stereo = await captureArchivedMix([noise, selected]);
  assert.ok(mono.output.length < selected.length);
  assert.deepEqual(stereo.output, mono.output);
});

test('ambiguous linked archives stop the real cast mixer before any audio work', async () => {
  const context = { sampleRate: 8000, createBuffer: () => assert.fail('no buffer for invalid link') };
  const first = { ...recorded, sourceText: turns[1].text };
  const conflicts: ProjectAsset[] = [
    { ...first, url: 'clip:another' },
    { ...first, id: 'alias', sourceText: 'Alter Dialog' },
    { ...first, id: 'alias', modelId: 'Qwen3-TTS 0.6B ZeroGPU', voiceLabel: 'Qwen:Ryan:elias' },
    { ...first, id: 'alias', type: 'music' },
  ];
  for (const conflict of conflicts) for (const assets of [[first, conflict], [conflict, first]]) {
    await assert.rejects(renderFilmCast(turns, assets, context,
      async () => assert.fail('no decode of ambiguous role'), async () => assert.fail('no synthesis for ambiguous role'), id => id), /passt nicht zur Rolle/);
  }
});

test('authored role direction is delivered to the synthesis adapter, independently of inferred scene mood', async () => {
  const sampleRate = 8000;
  const speechTurns = [
    {speakerId:'narrator',text:'Ein Satz.',performance:'narrator-sad' as const},
    {speakerId:'mara',text:'Ein Satz.',geminiVoice:'Kore' as const,performance:'actor-joyful' as const},
    {speakerId:'mara',text:'Ein Satz.',geminiVoice:'Kore' as const,performance:'actor-quiet' as const},
  ];
  const calls: unknown[] = [];
  const original = globalThis.FileReader;
  globalThis.FileReader = class {
    result = 'data:audio/wav;base64,YQ=='; onload: (()=>void)|null = null;
    readAsDataURL() { this.onload?.(); }
  } as unknown as typeof FileReader;
  try {
    const make = (length:number) => {
      const samples=Float32Array.from({length},(_,i)=>.18*Math.sin(i*.17));
      return {sampleRate,length,duration:length/sampleRate,numberOfChannels:1,getChannelData:()=>samples} as unknown as AudioBuffer;
    };
    await renderFilmCast(speechTurns, [], {sampleRate,createBuffer:(_c,n)=>make(n)}, async()=>make(800),
      async(text,_signal,id,direction)=>{calls.push([text,id,direction]);return 'clip:narrator';}, id=>id, undefined,
      async(text,voice,_signal,id,direction)=>{calls.push([text,id,voice,direction]);return 'clip:actor';}, false, ()=> 'actor-urgent');
    assert.deepEqual(calls, [['Ein Satz.','narrator','narrator-sad'],['Ein Satz.','mara','Kore','actor-joyful'],['Ein Satz.','mara','Kore','actor-quiet']]);
  } finally {globalThis.FileReader=original;}
});

test('invalid authored role data is rejected before archive decoding or any synthesis', async () => {
  const malformed = [{speakerId:'mara',text:'Hallo',performance:'unknown'}] as unknown as Parameters<typeof renderFilmCast>[0];
  await assert.rejects(renderFilmCast(malformed, [], {sampleRate:8000,createBuffer:()=>assert.fail()}, async()=>assert.fail(),async()=>assert.fail(),id=>id), /Ungültige Sprecherrollen/);
});

test('archived role duration must describe all PCM before missing speech is requested', async () => {
  const sampleRate = 8000;
  const samples = Float32Array.from({ length: 1600 }, (_, i) => .2 * Math.sin(i * .15));
  const invalid = { sampleRate, length: samples.length, numberOfChannels: 1, duration: .1, getChannelData: () => samples } as AudioBuffer;
  let requests = 0;
  await assert.rejects(renderFilmCast(turns, [recorded], { sampleRate, createBuffer: () => { throw Error('unexpected allocation'); } },
    async () => invalid, async () => { requests++; throw Error('unexpected synthesis'); }, id => id), /Sampletakt/);
  assert.equal(requests, 0);
});

test('unsupported cast output sample rate fails before any synthesis', async () => {
  let requests = 0;
  await assert.rejects(renderFilmCast([turns[0]], [], { sampleRate: 4000, createBuffer: () => { throw Error('unexpected allocation'); } },
    async () => { throw Error('unexpected decode'); }, async () => { requests++; throw Error('unexpected synthesis'); }, id => id), /Sampletakt/);
  assert.equal(requests, 0);
});

test('cast mixer rejects a mismatched output clock before serializing archive bytes', async () => {
  const sampleRate = 8000, samples = Float32Array.from({length: 800}, (_,i) => .2 * Math.sin(i * .15));
  const input = { sampleRate, length: samples.length, duration: samples.length / sampleRate, numberOfChannels: 1, getChannelData: () => samples } as AudioBuffer;
  const before = samples.slice();
  const context = { sampleRate, createBuffer: (_c: number, length: number, rate: number) => ({
    sampleRate: rate * 2, length, numberOfChannels: 1, getChannelData: () => new Float32Array(length),
  }) as AudioBuffer };
  await assert.rejects(renderFilmCast([turns[1]], [recorded], context, async () => input,
    async () => assert.fail('archive must not synthesize'), id => id), /Ausgabe-Sampletakt/);
  assert.deepEqual(samples, before);
});

test('cast preparation preserves quiet dynamics and removes microphone offset without modifying archives', async () => {
  const {centerCastChannel} = await import('../lib/filmCastAudio.ts');
  const clean = new Float32Array([0,0,.01,-.01,.4,-.4,0,0]);
  const biased = clean.map(x=>x+.25);
  const fixed = centerCastChannel(biased);
  assert.equal(centerCastChannel(clean),clean);
  assert.equal(biased[0],.25);
  assert.ok(fixed.every((x,i)=>Math.abs(x-clean[i])<1e-6));
});

test('a loud biased channel cannot drown out a quieter sustained performance', async () => {
  const noise = Float32Array.from({ length:800 },(_,i)=>.55+.003*Math.sin(i));
  const voice = Float32Array.from({ length:800 },(_,i)=>.08*Math.sin(i*.21));
  const {output}=await captureArchivedMix([noise,voice]);
  assert.deepEqual(output.subarray(40,760),voice.subarray(40,760));
});
