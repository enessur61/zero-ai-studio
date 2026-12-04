import assert from 'node:assert/strict';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { requestPiperVoiceover } from '../lib/api.ts';
import { sceneSpeechText } from '../lib/sceneSpeech.ts';
import { runAutonomousFilmProduction, FILM_PRODUCTION_DEFAULT_DURATION_SEC } from '../lib/filmProductionPipeline.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';
import type { VideoRenderResult } from '../lib/localVideoCompositor.ts';

// Real offline draft, API client and film coordinator. The HTTP transport,
// persistence and final browser encoder are fixtures, not a real MP4 export.
const idea = 'Ein verschlüsseltes Signal verändert eine Stadt.';
const characterDescription = 'English visual prompt and internal continuity notes';
const draft = buildOfflineFilmDraft({ idea, genre: 'Mystery', targetDurationSec: FILM_PRODUCTION_DEFAULT_DURATION_SEC, characterDescription });
assert.equal(draft.scenes.length, 4);
assert.equal(draft.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), 80);
assert.equal(draft.scenes[0].narrationText, idea);
assert.ok(draft.scenes.at(-1)?.title.includes('Ein neuer Anfang'));
assert.ok(draft.scenes.some(scene => scene.dialogueText));
assert.ok(draft.scenes.every(scene => sceneSpeechText(scene) === scene.subtitleText && !sceneSpeechText(scene).includes(characterDescription) && scene.imagePrompt.includes(characterDescription)));
for (const duration of [20, 80, 95, 600, 1200]) {
  const plan = buildOfflineFilmDraft({ idea, genre: 'Mystery', targetDurationSec: duration });
  assert.equal(plan.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), duration);
}
const project: StudioProject = {
  ...draft, id: 'offline-80-test', genre: 'Mystery', targetDurationSec: 80,
  characterIds: [], assets: [], snapshots: [], status: 'Konzept', version: 1,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  scenes: draft.scenes.map((scene, index): FilmScene => ({
    ...scene, cameraMovement: scene.cameraMovement as FilmScene['cameraMovement'],
    id: `scene-${index}`, index: index + 1, characterIds: [], dialogueText: scene.dialogueText ?? '', status: 'Entwurf',
  })),
};
const wav = { audioDataUrl: 'data:audio/wav;base64,UklGRg==', modelUsed: 'Piper fixture', costEur: 0, paidFallback: false };
const originalFetch = globalThis.fetch;
const requests: string[] = [];
const renderFixture = (durationSec: number): VideoRenderResult => {
  const blob = new Blob(['synthetic encoder result'], { type: 'video/mp4' });
  return { videoUrl: URL.createObjectURL(blob), mimeType: 'video/mp4', blob, durationSec, sizeBytes: blob.size,
    hasAudioTrack: true, audioTrackMetadataVerified: true, videoDecodeVerified: true, audioPlaybackVerified: false, browserAudioTrackDetected: true };
};
try {
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), '/api/audio/tts/piper');
    assert.ok(new Headers(init?.headers).get('Idempotency-Key'));
    requests.push(JSON.parse(String(init?.body)).text);
    return Response.json(wav);
  };
  const progress: string[] = [];
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: (scene, signal) => requestPiperVoiceover(sceneSpeechText(scene), signal),
    saveProject: async (id, scenes) => {
      assert.equal(id, project.id);
      assert.ok(scenes.every(scene => scene.audioDataUrl === wav.audioDataUrl));
      return { ...project, version: 2, scenes };
    },
    renderVideo: async (saved, report) => {
      assert.equal(saved.version, 2);
      assert.equal(saved.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), 80);
      assert.ok(saved.scenes.every(scene => scene.audioDataUrl === wav.audioDataUrl));
      report(99, 'encoder fixture');
      return renderFixture(80);
    },
  }, event => progress.push(event.stage));
  assert.equal(result.voiceoversReady, 4);
  assert.equal(result.video.durationSec, 80);
  assert.equal(result.video.audioPlaybackVerified, false);
  assert.deepEqual(requests, project.scenes.map(sceneSpeechText));
  assert.equal(progress.at(-1), 'complete');
  URL.revokeObjectURL(result.video.videoUrl);

  const baseServices = {
    createDraft: async () => ({ project }),
    generateVoiceover: async () => wav,
    saveProject: async (_id: string, scenes: FilmScene[]) => ({ ...project, scenes }),
    renderVideo: async () => renderFixture(80),
  };
  await assert.rejects(() => runAutonomousFilmProduction({ ...baseServices,
    saveProject: async (_id, scenes) => ({ ...project, scenes: scenes.map((scene, index) => ({ ...scene, durationSec: scene.durationSec + (index === 0 ? 1 : index === 1 ? -1 : 0) })) }),
    renderVideo: async () => { throw new Error('renderer must not start'); },
  }), /einzelne Szenendauern/);
  await assert.rejects(() => runAutonomousFilmProduction({ ...baseServices,
    saveProject: async (_id, scenes) => ({ ...project, id: 'wrong', scenes }),
    renderVideo: async () => { throw new Error('renderer must not start'); },
  }), /anderes Filmprojekt/);
  await assert.rejects(() => runAutonomousFilmProduction({
    ...baseServices,
    requireVoiceover: true,
    generateVoiceover: async () => { throw new Error('Lokale Stimme ausgefallen'); },
    renderVideo: async () => assert.fail('requested narration must not fall through to a silent render'),
  }), /Lokale Stimme ausgefallen/);
  const silentMp4 = { ...renderFixture(80), hasAudioTrack: false };
  await assert.rejects(() => runAutonomousFilmProduction({
    ...baseServices, requireVoiceover: true, renderVideo: async () => silentMp4,
  }), /keine Sprecher-Tonspur/);
  await assert.rejects(() => originalFetch(silentMp4.videoUrl), 'unexpected silent output must release its URL');
  const droppedVoice = await runAutonomousFilmProduction({ ...baseServices,
    saveProject: async (_id, scenes) => ({ ...project, scenes: scenes.map((scene, index) => index === 0 ? { ...scene, audioDataUrl: undefined } : scene) }),
  });
  assert.equal(droppedVoice.voiceoversReady, 3);
  assert.ok(droppedVoice.warnings.some(warning => warning.includes('Sprachaufnahme wurde nicht gespeichert')));
  URL.revokeObjectURL(droppedVoice.video.videoUrl);
  for (const duration of [0, 79, 81, 1201]) {
    const invalid = renderFixture(duration);
    await assert.rejects(() => runAutonomousFilmProduction({ ...baseServices, renderVideo: async () => invalid }), /Filmlänge|20-Minuten-Limit/);
    await assert.rejects(() => originalFetch(invalid.videoUrl), 'rejected export URL must be revoked');
  }
  const silentWebm = { ...renderFixture(80), mimeType: 'video/webm', hasAudioTrack: false, audioTrackMetadataVerified: false };
  await assert.rejects(() => runAutonomousFilmProduction({ ...baseServices, renderVideo: async () => silentWebm }), /nicht vollständig validiert/);
  await assert.rejects(() => originalFetch(silentWebm.videoUrl), 'silent WebM must not escape the MP4-only workflow');
  assert.equal(requests.length, 4, 'only the four simulated Piper requests were made');
} finally { globalThis.fetch = originalFetch; }
console.log('offline film production: 80s draft, four Piper client calls, saved scenes, render handoff and duration/identity rejection passed (encoder fixture)');
