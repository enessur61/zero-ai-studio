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

const authored = buildOfflineFilmDraft({
  idea: 'Ada hebt im Wald einen roten Schlüssel auf.\nGeräusch: bei 2s Schritte\nAda betritt das Forschungslabor.\nErzähler: Niemand sollte hier sein.\nDialog: Das ist keine Übung.\nAda öffnet an der Küste den versiegelten Koffer.\nTon: bei 3s Klopfen; durchgehend leiser Regen.',
  genre: 'Mystery', targetDurationSec: 80, fullClipMode: true,
});
const scenesWithActions = ['roten Schlüssel', 'Forschungslabor', 'versiegelten Koffer'].map(action => {
  const shots = authored.scenes.filter(scene => scene.videoPrompt.includes(action));
  assert.equal(shots.length, 1);
  return shots[0];
});
assert.deepEqual(scenesWithActions.map(scene => scene.location), ['Dichter Wald', 'Modernes Forschungslabor', 'Küste am offenen Meer']);
assert.ok(authored.scenes.indexOf(scenesWithActions[0]) < authored.scenes.indexOf(scenesWithActions[1]));
assert.ok(authored.scenes.indexOf(scenesWithActions[1]) < authored.scenes.indexOf(scenesWithActions[2]));
assert.equal(sceneSpeechText(scenesWithActions[1]), 'Niemand sollte hier sein. Das ist keine Übung.');
assert.equal(scenesWithActions[1].subtitleText, 'Niemand sollte hier sein. Das ist keine Übung.');
assert.match(scenesWithActions[0].soundCue, /bei 2s Schritte/);
assert.match(scenesWithActions[2].soundCue, /bei 3s Klopfen/);
assert.ok(authored.scenes.every(scene => scene.soundCue.includes('leiser Regen') && !sceneSpeechText(scene).includes('bei 2s Schritte')));
assert.equal(authored.scenes.reduce((total, scene) => total + scene.durationSec, 0), 80);

const compact = buildOfflineFilmDraft({
  idea: 'Mila öffnet die Truhe; Mila liest die Karte; Mila dreht den Schlüssel; Mila hebt den Hebel; Mila findet den Brief; Mila schließt die Truhe',
  genre: 'Abenteuer', targetDurationSec: 20,
});
assert.equal(compact.scenes.length, 4);
for (const action of ['öffnet die Truhe', 'liest die Karte', 'dreht den Schlüssel', 'hebt den Hebel', 'findet den Brief', 'schließt die Truhe']) {
  assert.equal(compact.scenes.filter(scene => scene.videoPrompt.includes(action)).length, 1);
}

const workspaceSeriesIdea = 'Serie: Das Licht am Fjord\nStaffel 1 Folge 1\nProduziere einen 80 Sekunden langen Film als lokales Storyboard mit Erzähler und deutschen Untertiteln. Eine Kartografin bringt bei Nacht eine alte Seekarte zum Leuchtturm. Dort entdeckt sie ein zweites Licht im Nebel.';
const workspaceSeries = buildOfflineFilmDraft({ idea: workspaceSeriesIdea, genre: 'Mystery', targetDurationSec: 80 });
assert.equal(workspaceSeries.logline, workspaceSeriesIdea);
assert.equal(workspaceSeries.scenes.reduce((seconds, scene) => seconds + scene.durationSec, 0), 80);
assert.match(workspaceSeries.scenes[0].subtitleText, /Kartografin.*Seekarte.*Leuchtturm/);
assert.match(workspaceSeries.scenes.map(scene => scene.subtitleText).join(' '), /zweites Licht im Nebel/);
assert.doesNotMatch(workspaceSeries.scenes.map(scene => sceneSpeechText(scene)).join(' '), /Serie:|Staffel 1|Produziere|80 Sekunden/);
assert.doesNotMatch(workspaceSeries.title, /Serie:|Staffel 1|Produziere/);

{
  const opening='Im alten Funkhaus am Hafen betrachtet Mara nachts die leere Tafel der Schiffsabfahrten.';
  const testTitle=(idea:string)=>buildOfflineFilmDraft({idea,genre:'Drama',targetDurationSec:80}).title;
  assert.equal(testTitle(opening),'Im alten Funkhaus am Hafen betrachtet Mara nachts die leere Tafel der…');
  const long=testTitle('a'.repeat(70)+'🗼 keine kurze Eröffnung.');
  assert.equal(long,'a'.repeat(70)+'…');
  assert.equal(testTitle('Abfahrt am Hafen.'),'Abfahrt am Hafen');
}

const authoredSeries = buildOfflineFilmDraft({
  idea: 'Unter dem Meer\nS2E4\nErzähler: Staffel 1 war der Name auf der Tür.\nIben öffnet das Fenster.',
  genre: 'Drama', targetDurationSec: 20,
});
assert.match(authoredSeries.scenes[0].subtitleText, /Staffel 1 war der Name auf der Tür/);
assert.doesNotMatch(authoredSeries.scenes.map(scene => sceneSpeechText(scene)).join(' '), /S2E4|Unter dem Meer/);

{
  const story = buildOfflineFilmDraft({ genre:'Drama',targetDurationSec:80,idea:[
    'Beide gehen am frühen Morgen über den Holzsteg.',
    'Erzähler: Die Nacht im Wald ist vorbei.',
    'Sie öffnen die Kiste.',
    'Dialog: Erinnerst du dich an das Labor?',
    'Sie wandern durch den Wald bei Nacht.',
    'Die Sonne geht auf. Am Horizont wird es hell.',
  ].join('\n') });
  assert.deepEqual(story.scenes.map(s=>s.location),['Hafen am Wasser','Hafen am Wasser','Dichter Wald','Dichter Wald']);
  assert.deepEqual(story.scenes.map(s=>s.timeOfDay),['Früher Morgen','Früher Morgen','Nacht','Früher Morgen']);
  const interior = buildOfflineFilmDraft({ genre:'Drama',targetDurationSec:60,idea:
    'Ein Traum beginnt.\nSie stehen an der Küste.\nIn der Küche schaut Ada aufs Meer.' });
  assert.deepEqual(interior.scenes.map(s=>s.location),['Atmosphärischer, filmischer Schauplatz','Küste am offenen Meer','Wohnung','Wohnung']);
}
