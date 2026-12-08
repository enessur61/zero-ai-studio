import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInfinityProductionPlan } from '../src/zero/compiler/infinityProductionPlan.ts';
import { prepareWorkspaceFilmRun } from '../src/zero/workspace/workspaceFilmRun.ts';

test('one universal prompt becomes a bounded production plan before provider work', () => {
  const plan = buildInfinityProductionPlan(
    'Serie: Die Zukunft\n80 Sekunden 9:16 deutsch, 3D-CGI Mystery, Elias und Mara führen emotionale Dialoge. Erzähle natürlich.',
    [{ id: 'elias', name: 'Elias' }, { id: 'mara', name: 'Mara' }],
    true,
  );
  assert.equal(plan.durationSec, 80);
  assert.equal(plan.aspectRatio, '9:16');
  assert.equal(plan.resolution, '1080p');
  assert.equal(plan.language, 'de');
  assert.equal(plan.seriesTitle, 'Die Zukunft');
  assert.deepEqual(plan.characters.map(character => character.id), ['elias', 'mara']);
  assert.equal(plan.strictClips, true);
  assert.equal(plan.styleSource, 'explicit');
  assert.ok(plan.styles.includes('3d-cgi'));
  assert.equal(plan.duplicateProviderRequestsBlocked, true);
  assert.deepEqual(plan.stages, ['script', 'characters', 'images', 'voice', 'animation', 'sound', 'music', 'subtitles', 'quality', 'export']);
});

test('public plans require consent and local data films remain offline', () => {
  assert.throws(
    () => buildInfinityProductionPlan('80 Sekunden Film über Elias', [{ id: 'elias', name: 'Elias' }], false),
    /Medienfreigabe/,
  );
  const local = buildInfinityProductionPlan(
    'ZERO DATENFILM\nTitel: Reise\nFormat: 9:16\nKartenroute: Stuttgart@48.78,9.18 | Berlin@52.52,13.405',
    [],
    false,
  );
  assert.equal(local.offlineOnly, true);
  assert.equal(local.publicMediaConsentRequired, false);
  assert.equal(local.strictClips, false);
  assert.ok(!local.stages.includes('images'));
  assert.ok(!local.stages.includes('voice'));
  const narrated = buildInfinityProductionPlan(
    'ZERO DATENFILM\nTitel: Reise\nKartenroute: Stuttgart@48.78,9.18 | Berlin@52.52,13.405\nErzähler: Wir reisen nach Norden.',
    [],
    false,
  );
  assert.ok(narrated.stages.includes('voice'));
});

test('compiler plan and one-prompt workspace agree on default and explicit-silence narration', () => {
  const options = { dataFilm: false, dataNarration: false, allowPublicMedia: true, characters: [] };
  for (const prompt of ['Ein kurzer Mysteryfilm über einen Fund im Wald.', 'Ein Stummfilm ohne Sprecherstimme.']) {
    const plan = buildInfinityProductionPlan(prompt, [], true);
    const run = prepareWorkspaceFilmRun(prompt, plan.durationSec, options);
    assert.equal(plan.stages.includes('voice'), run.autoVoice);
  }
  const silent = buildInfinityProductionPlan('Ein Stummfilm ohne Sprecherstimme.', [], true);
  assert.ok(!silent.stages.includes('voice'));
});

test('unsupported language and 4K specifications stop before media work', () => {
  assert.throws(() => buildInfinityProductionPlan('80 Sekunden auf Englisch. 1080p.', [], true), /nur Deutsch/);
  assert.throws(() => buildInfinityProductionPlan('80 Sekunden 2160p.', [], true), /4K/);
});
