import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { buildVideoSubtitleCues } from '../lib/videoSubtitles.ts';
import { spokenGermanText } from '../lib/sceneSpeech.ts';
const fps = 24;
const pilot = buildOfflineFilmDraft({ idea: 'PROJECT ZERO – DIE NACHRICHT', genre: 'Mystery', targetDurationSec: 80 });
const frames = pilot.scenes.map(s => ({ frameCount: s.durationSec * fps }));

test('pilot caption pagination preserves complete short sentences and the message hook', () => {
  const cues = buildVideoSubtitleCues(pilot.scenes, frames, fps);
  assert.equal(cues[0].at(-1)?.text, 'Du hast mich gestern getötet.');
  assert.equal(cues[1][0].text, 'Er überprüft den Absender.');
  assert.equal(cues[7].at(-1)?.text, 'Nichts ist zufällig.');
  assert.deepEqual(cues[3].map(c => c.text), ['Ein Geräusch kommt aus dem Flur.', 'Elias folgt ihm,', 'obwohl er allein sein sollte.']);
  for (const [i, scene] of pilot.scenes.entries()) {
    assert.equal(cues[i].map(c => c.text).join(' '), scene.subtitleText);
    assert.ok(cues[i].every(c => c.text.split(' ').length <= 7 && Array.from(c.text).length <= 58));
  }
});
test('clock readings remain together even at the seven-word page boundary', () => {
  const text = 'Er blickt noch einmal genau auf 02:13 Uhr und erschrickt.';
  const [cues] = buildVideoSubtitleCues([{ narrationText: text }], [{ frameCount: 240 }], fps);
  assert.equal(cues.map(c => c.text).join(' '), text);
  assert.ok(cues.some(c => c.text.includes('02:13 Uhr')));
});
test('spoken clock expansion contributes to the estimated cue duration without changing displayed text', () => {
  const text = '02:13 Uhr. Elias erhält eine Nachricht: Du hast mich gestern getötet.';
  const [cues] = buildVideoSubtitleCues([{ narrationText: text }], [{ frameCount: 240 }], fps, new Map([[0, 6]]));
  const weights = cues.map(c => Array.from(spokenGermanText(c.text)).length);
  const available = 144;
  assert.equal(cues[0].endFrame, 1 + Math.floor((available - cues.length) * weights[0] / weights.reduce((n, w) => n + w, 0)));
  assert.equal(cues.at(-1)?.endFrame, available);
  assert.equal(cues.map(c => c.text).join(' '), text);
});
