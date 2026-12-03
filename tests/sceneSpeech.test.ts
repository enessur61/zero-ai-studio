import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneSpeechText, spokenGermanText } from '../lib/sceneSpeech.ts';
import { completeFilmVoiceovers } from '../lib/filmVoicePreparation.ts';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { buildVideoSubtitleCues } from '../lib/videoSubtitles.ts';
import type { FilmScene } from '../src/types/zero.ts';

test('narration and dialogue speak in order, without duplicating identical lines', () => {
  assert.equal(sceneSpeechText({ narrationText: '  ', dialogueText: '  Wer bist du?  ' }), 'Wer bist du?');
  assert.equal(sceneSpeechText({ narrationText: 'Elias wartet.', dialogueText: 'Hallo' }), 'Elias wartet. Hallo');
  assert.equal(sceneSpeechText({ narrationText: 'Elias wartet', dialogueText: 'Hallo' }), 'Elias wartet. Hallo');
  assert.equal(sceneSpeechText({ narrationText: 'Hallo', dialogueText: ' Hallo ' }), 'Hallo');
  assert.equal(sceneSpeechText({}), '');
});
test('German clock reading expands naturally without changing script punctuation', () => {
  const script = 'Um 02:13 Uhr klingelt das Handy. Um 01:00 Uhr war es still.';
  assert.equal(spokenGermanText(script), 'Um zwei Uhr dreizehn klingelt das Handy. Um ein Uhr war es still.');
  assert.equal(spokenGermanText('23:59 Uhr, 00:01 Uhr, 12:21 Uhr'), 'dreiundzwanzig Uhr neunundfünfzig, null Uhr eins, zwölf Uhr einundzwanzig');
});
test('timestamps and invalid clock readings are not rewritten', () => {
  const script = '02:13; 24:00 Uhr; 12:60 Uhr; 1:02:13 Uhr; 102:13 Uhr.';
  assert.equal(spokenGermanText(script), script);
});

test('clock expansion does not turn previously accepted text into an overlong TTS request', () => {
  const text = 'x'.repeat(1589) + ' 02:13 Uhr';
  assert.ok(text.length <= 1600);
  assert.equal(spokenGermanText(text), text);
});
test('dialogue fallback reaches original voice preparation, asset matching and caption functions', async () => {
  const scene: FilmScene = { id: 's1', index: 1, title: 'Die Nachricht', location: 'Wohnung', timeOfDay: 'Nacht', durationSec: 8,
    cameraMovement: 'Statisch', characterIds: ['elias'], narrationText: '', dialogueText: 'Um 02:13 Uhr warst du hier.', subtitleText: '',
    soundCue: '', imagePrompt: 'Wohnung', videoPrompt: 'Elias schaut', status: 'Entwurf' };
  const wav = 'data:audio/wav;base64,YQ==';
  const requests: string[] = [];
  const prepared = await completeFilmVoiceovers([scene], { generate: async s => {
    requests.push(spokenGermanText(sceneSpeechText(s))); return { audioDataUrl: wav };
  } });
  assert.deepEqual(requests, ['Um zwei Uhr dreizehn warst du hier.']);
  assert.equal(prepared.voiceoversReady, 1);
  assert.equal(prepared.scenes[0].audioDataUrl, wav);
  assert.equal(scene.audioDataUrl, undefined);
  assert.equal(assignMatchingVoiceAssets([scene], [{ type: 'audio', url: wav, sourceText: scene.dialogueText }]).assigned, 1);
  const [captions] = buildVideoSubtitleCues(prepared.scenes, [{ frameCount: 192 }], 24, new Map([[0, 3]]));
  assert.equal(captions.map(c => c.text).join(' '), scene.dialogueText);
  assert.equal(captions.at(-1)?.endFrame, 72);
});
