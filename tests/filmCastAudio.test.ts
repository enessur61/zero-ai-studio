import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    assert.deepEqual(calls, ['clip:narrator', 'clip:mara']);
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
  assert.equal(castGapSeconds(speaker, { speakerId: 'mara', text: 'Ich bin hier.' }), 0.1);
  assert.equal(castGapSeconds(speaker, { speakerId: 'elias', text: 'Ja.' }), 0.22);
  assert.equal(castGapSeconds({ ...speaker, text: 'Geh.' }, { speakerId: 'elias', text: 'Gut.' }), 0.16);
});

test('wrong archived role is rejected before narrator synthesis or decoding', async () => {
  const wrong = { ...recorded, modelId: 'Qwen3-TTS 0.6B ZeroGPU', sourceText: turns[1].text, voiceLabel: 'Qwen:Vivian:elias', url: 'data:audio/wav;base64,YQ==' };
  await assert.rejects(renderFilmCast(turns, [wrong], { sampleRate: 8000, createBuffer: () => assert.fail() },
    async () => assert.fail('wrong recording must not be decoded'), async () => assert.fail('no new synthesis'), id => id), /passt nicht zur Rolle/);
});
