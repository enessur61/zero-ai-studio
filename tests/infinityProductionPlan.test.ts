import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInfinityProductionPlan } from '../src/zero/compiler/infinityProductionPlan.ts';
import { prepareWorkspaceFilmRun } from '../src/zero/workspace/workspaceFilmRun.ts';
import { preflightNewDirectorMedia } from '../src/zero/intelligence/filmMediaRouter.ts';
import { resolveFilmDirectorDraft } from '../server/offlineFilmDraft.ts';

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
  assert.equal(buildInfinityProductionPlan('Die Zukunft\nS01E02\n80 Sekunden Film', [], true).seriesTitle, 'Die Zukunft');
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

test('local storyboard plan reaches the real offline draft without probing models', async () => {
  const prompt = 'Lokales Storyboard: eine 80 Sekunden lange Reise nach Norden.';
  const compiled = buildInfinityProductionPlan(prompt);
  assert.equal(compiled.offlineOnly, true);
  assert.equal(compiled.publicMediaConsentRequired, false);
  assert.equal(compiled.strictClips, false);
  assert.ok(compiled.stages.includes('voice'));
  const run = prepareWorkspaceFilmRun(prompt, compiled.durationSec, {
    dataFilm: false, dataNarration: false, allowPublicMedia: false, characters: [],
  });
  assert.equal(run.voiceMode, 'local');
  const external = async (): Promise<never> => assert.fail('a local storyboard must not check or call providers');
  const route = await preflightNewDirectorMedia({
    strictClips: run.fullClipMode,
    audioAnimationPossible: run.sendAudioReferences,
    automaticVoice: run.autoVoice,
    allowCloudCast: run.autoCloudCastConsent,
  }, { video: external, thorsten: external, gemini: external, qwen: external });
  assert.equal(route, undefined);
  const { draft } = await resolveFilmDirectorDraft({
    idea: run.idea,
    genre: run.genre,
    targetDurationSec: run.targetDurationSec,
    fullClipMode: run.fullClipMode,
    roleDialogue: run.roleDialogue,
  }, run.offlineOnly, external);
  assert.equal(draft.scenes.reduce((seconds, scene) => seconds + scene.durationSec, 0), 80);
  assert.ok(draft.scenes.every(scene => scene.subtitleText && !('videoUrl' in scene)));
});

test('unsupported language and 4K specifications stop before media work', () => {
  assert.throws(() => buildInfinityProductionPlan('80 Sekunden auf Englisch. 1080p.', [], true), /nur Deutsch/);
  assert.throws(() => buildInfinityProductionPlan('80 Sekunden 2160p.', [], true), /4K/);
});

test('explicit silence reaches compiler, workspace and preflight without speech consent or probes', async () => {
  const prompt = '80 Sekunden Film, keine Sprecherstimme, nur Musik und Untertitel.';
  const plan = buildInfinityProductionPlan(prompt, [], true);
  const run = prepareWorkspaceFilmRun(prompt, plan.durationSec, {dataFilm:false,dataNarration:false,allowPublicMedia:true,characters:[]});
  assert.ok(!plan.stages.includes('voice'));
  assert.equal(run.voiceMode,'none');
  assert.equal(run.autoVoice,false);
  assert.equal(run.roleDialogue,false);
  assert.equal(run.sendAudioReferences,false);
  assert.equal(run.autoCloudCastConsent,false);
  const unexpected = async (): Promise<never> => assert.fail('silent film must not probe speech or audio video');
  let video = 0;
  assert.equal(await preflightNewDirectorMedia({strictClips:run.fullClipMode,audioAnimationPossible:run.sendAudioReferences,automaticVoice:run.autoVoice,allowCloudCast:run.autoCloudCastConsent},{video:async()=>{video++;},videoQuotaFloor:unexpected,thorsten:unexpected,gemini:unexpected,qwen:unexpected}),undefined);
  assert.equal(video,1);
});
