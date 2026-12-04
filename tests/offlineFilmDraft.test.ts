import assert from 'node:assert/strict';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { resolveNarrativeAction } from '../lib/narrativeActionMotion.ts';
import { usesNarrativeScene3d } from '../lib/narrativeScene3d.ts';
import { sceneSpeechText } from '../lib/sceneSpeech.ts';
for (const duration of [20, 80, 95, 600, 1200]) {
  const draft = buildOfflineFilmDraft({ idea: 'Ein verschlüsseltes Signal verändert eine Stadt.', genre: 'Mystery', targetDurationSec: duration });
  assert.equal(draft.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), duration);
  assert.ok(draft.scenes.length >= 4 && draft.scenes.length <= 30);
  assert.ok(draft.scenes.every((scene) => scene.title && scene.location && sceneSpeechText(scene) && scene.imagePrompt && scene.videoPrompt));
}
assert.equal(buildOfflineFilmDraft({ idea: 'Ein Signal in Berlin', genre: 'Thriller', targetDurationSec: 80 }).scenes[0].location, 'Berlin – U-Bahn-Station');
assert.throws(() => buildOfflineFilmDraft({ idea: ' ', genre: 'Drama', targetDurationSec: 80 }), /Filmidee/);
for (const idea of ['Eine Gärtnerin entdeckt eine leuchtende Pflanze im Wald.', 'Ein Techniker findet eine Spur auf dem Mars.', 'PROJECT ZERO – DIE NACHRICHT']) {
  const draft = buildOfflineFilmDraft({ idea, genre: 'Abenteuer', targetDurationSec: 80 });
  const actions = draft.scenes.map(({ videoPrompt }) => {
    assert.match(videoPrompt, /Renderstil: Figur 2D/);
    assert.equal(usesNarrativeScene3d(videoPrompt), false);
    return resolveNarrativeAction(videoPrompt);
  });
  assert.ok(actions.every(Boolean));
  assert.ok(new Set(actions).size > 1, 'a whole episode must not reuse just one action');
}
const continuation = buildOfflineFilmDraft({
  idea: 'PROJECT ZERO – DIE NACHRICHT erreicht ein zweites Telefon.',
  genre: 'Mystery',
  targetDurationSec: 80,
  fullClipMode: true,
  previousEpisode: { title: 'Die erste Nachricht', ending: 'Am Ende ruft eine unbekannte Zeugin an.' },
});
assert.match(continuation.story, /Die erste Nachricht/);
assert.match(continuation.screenplay, /unbekannte Zeugin/);
assert.ok(continuation.scenes.every(scene => !scene.imagePrompt.includes('unbekannte Zeugin') && !sceneSpeechText(scene).includes('unbekannte Zeugin')));
assert.notEqual(continuation.title, 'DIE NACHRICHT');
console.log('offlineFilmDraft: 5 duration cases + location + blank-idea validation passed');

const rainFilm = buildOfflineFilmDraft({
  idea: 'Mara hört Schritte vor der Tür; durchgehend leiser Regen.',
  genre: 'Mystery', targetDurationSec: 80,
});
assert.ok(rainFilm.scenes.every(scene => scene.soundCue.includes('leiser Regen')));
assert.ok(rainFilm.scenes.every(scene => !sceneSpeechText(scene).includes('durchgehend')));
assert.match(rainFilm.logline, /durchgehend leiser Regen/);
