import assert from 'node:assert/strict';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
for (const duration of [20, 80, 95, 600, 1200]) {
  const draft = buildOfflineFilmDraft({ idea: 'Ein verschlüsseltes Signal verändert eine Stadt.', genre: 'Mystery', targetDurationSec: duration });
  assert.equal(draft.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), duration);
  assert.ok(draft.scenes.length >= 4 && draft.scenes.length <= 30);
  assert.ok(draft.scenes.every((scene) => scene.title && scene.location && scene.narrationText && scene.imagePrompt && scene.videoPrompt));
}
assert.equal(buildOfflineFilmDraft({ idea: 'Ein Signal in Berlin', genre: 'Thriller', targetDurationSec: 80 }).scenes[0].location, 'Berlin – U-Bahn-Station');
assert.throws(() => buildOfflineFilmDraft({ idea: ' ', genre: 'Drama', targetDurationSec: 80 }), /Filmidee/);
console.log('offlineFilmDraft: 5 duration cases + location + blank-idea validation passed');
