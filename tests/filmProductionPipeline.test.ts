import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAutonomousFilmProduction } from '../lib/filmProductionPipeline.ts';
import { prepareFullSceneClips } from '../lib/fullSceneClips.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeScene(index: number, durationSec: number): FilmScene {
  return {
    id: `scene-${index}`,
    index,
    title: `Szene ${index}`,
    location: 'Berlin',
    timeOfDay: 'Nacht',
    durationSec,
    cameraMovement: 'Statisch',
    characterIds: [],
    narrationText: `Erzähltext ${index}`,
    dialogueText: '',
    subtitleText: `Untertitel ${index}`,
    soundCue: 'Tiefe Atmosphäre',
    imagePrompt: 'Cinematic Berlin night',
    videoPrompt: 'Slow cinematic movement',
    status: 'Entwurf',
    ...(index === 1 ? { imageUrl: 'data:image/jpeg;base64,AAAA' } : {}),
  };
}

function makeProject(scenes: FilmScene[]): StudioProject {
  return {
    id: 'project-test',
    title: 'ZERO Testepisode',
    logline: 'Eine Nachricht verändert alles.',
    genre: 'Thriller',
    targetDurationSec: scenes.reduce((sum, scene) => sum + scene.durationSec, 0),
    concept: 'Noir',
    story: 'Testgeschichte',
    screenplay: 'Testdrehbuch',
    characterIds: [],
    scenes,
    assets: [],
    snapshots: [],
    status: 'Konzept',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeVideo(durationSec: number) {
  const blob = new Blob(['verified test MP4']);
  return {
    videoUrl: 'blob:zero-test-video',
    mimeType: 'video/mp4',
    blob,
    durationSec,
    sizeBytes: blob.size,
    hasAudioTrack: true,
    audioTrackMetadataVerified: true,
    videoDecodeVerified: true,
    audioPlaybackVerified: false as const,
    browserAudioTrackDetected: true,
  };
}

{
  const events: string[] = [];
  const progress: Array<{ percent: number; stage: string }> = [];
  const original = makeProject([makeScene(1, 29), makeScene(2, 29)]);
  const result = await runAutonomousFilmProduction({
    createDraft: async () => {
      events.push('draft');
      return { project: original, imageGenerationWarnings: ['FLUX für eine Szene nicht verfügbar.'] };
    },
    generateVoiceover: async (scene) => {
      events.push(`voice-${scene.index}`);
      if (scene.index === 2) throw new Error('Free-Tier-Kontingent ausgeschöpft');
      return { audioDataUrl: 'data:audio/wav;base64,AAAA', modelUsed: 'free-tts' };
    },
    saveProject: async (projectId, scenes) => {
      events.push('save');
      assert.equal(projectId, original.id);
      assert.ok(scenes[0].audioDataUrl);
      assert.equal(scenes[1].audioDataUrl, undefined);
      return { ...original, scenes };
    },
    renderVideo: async (project, onProgress) => {
      events.push('render');
      assert.equal(project.scenes.length, 2);
      onProgress(50, 'Halbzeit');
      return makeVideo(58);
    },
  }, (item) => progress.push({ percent: item.percent, stage: item.stage }));

  assert.deepEqual(events, ['draft', 'voice-1', 'voice-2', 'save', 'render']);
  assert.equal(result.imagesReady, 1);
  assert.equal(result.voiceoversReady, 1);
  assert.equal(result.video.durationSec, 58);
  assert.ok(result.warnings.some((warning) => warning.includes('FLUX')));
  assert.ok(result.warnings.some((warning) => warning.includes('Kontingent ausgeschöpft')));
  assert.equal(progress.at(-1)?.stage, 'complete');
  assert.equal(progress.at(-1)?.percent, 100);
}

{
  const project = makeProject([makeScene(1, 15), makeScene(2, 15), makeScene(3, 15), makeScene(4, 15)]);
  const persisted: FilmScene[] = [];
  let generated = 0;
  let renderedClips = 0;
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    generateVideoClip: async (scene, projectId) => {
      generated += 1;
      assert.ok(scene.videoPrompt.length > 0);
      assert.equal(projectId, project.id);
      return URL.createObjectURL(new Blob(['clip']));
    },
    saveVideoClip: async (projectId, sceneId) => {
      assert.equal(projectId, project.id);
      assert.ok(project.scenes.some((scene) => scene.id === sceneId));
      return { serverPersisted: true };
    },
    saveProject: async (_id, scenes) => {
      persisted.push(...scenes);
      assert.ok(scenes.every((scene) => !scene.videoUrl), 'temporary blob URLs must never be persisted');
      return { ...project, scenes };
    },
    renderVideo: async (renderProject) => {
      renderedClips = renderProject.scenes.filter((scene) => Boolean(scene.videoUrl)).length;
      assert.equal(renderedClips, 3, 'at most three Wan clips are attached to one episode');
      return makeVideo(60);
    },
  });
  assert.equal(generated, 3);
  assert.equal(renderedClips, 3);
  assert.ok(result.warnings.some((warning) => warning.includes('maximal 3 KI-Clips')));
  assert.ok(persisted.every((scene) => !scene.videoUrl));
}

{
  const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
  let rendered = false;
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    generateVideoClip: async () => { throw new Error('Wan-GPU ist gesperrt'); },
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async (renderProject) => {
      rendered = true;
      assert.ok(renderProject.scenes.every((scene) => !scene.videoUrl));
      return makeVideo(40);
    },
  });
  assert.equal(rendered, true, 'Wan failures must fall back to local storyboard rendering');
  assert.ok(result.warnings.some((warning) => warning.includes('Wan-GPU ist gesperrt')));
  assert.ok(result.warnings.some((warning) => warning.includes('Storyboard-Schnitt')));
}

{
  const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
  let renderAttempts = 0;
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    generateVideoClip: async (_scene, projectId) => {
      assert.equal(projectId, project.id);
      return URL.createObjectURL(new Blob(['valid temporary clip']));
    },
    saveVideoClip: async () => ({ serverPersisted: true }),
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async (renderProject) => {
      renderAttempts += 1;
      if (renderAttempts === 1) {
        assert.ok(renderProject.scenes.some((scene) => scene.videoUrl));
        throw new Error('Browser kann MP4-Codec nicht dekodieren');
      }
      assert.ok(renderProject.scenes.every((scene) => !scene.videoUrl), 'retry must use local storyboard frames only');
      return makeVideo(40);
    },
  });
  assert.equal(renderAttempts, 2);
  assert.equal(result.video.durationSec, 40);
  assert.ok(result.warnings.some((warning) => warning.includes('lokalem Storyboard-Schnitt')));
}

{
  const overLimit = makeProject([makeScene(1, 601), makeScene(2, 600)]);
  let providerCalls = 0;
  await assert.rejects(
    () => runAutonomousFilmProduction({
      createDraft: async () => ({ project: overLimit }),
      generateVoiceover: async () => {
        providerCalls += 1;
        return { audioDataUrl: 'data:audio/wav;base64,AAAA' };
      },
      saveProject: async (_id, scenes) => ({ ...overLimit, scenes }),
      renderVideo: async () => makeVideo(1201),
    }),
    /20-Minuten-Limit/,
  );
  assert.equal(providerCalls, 0, 'over-limit productions must stop before provider calls');
}

{
  const project = makeProject([makeScene(1, 20)]);
  let rendered = false;
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'https://not-audio.example/file.wav' }),
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async () => {
      rendered = true;
      return makeVideo(20);
    },
  });
  assert.equal(result.voiceoversReady, 0);
  assert.ok(result.warnings.some((warning) => warning.includes('gültige Audio-Data-URL')));
  assert.equal(rendered, true, 'a bad optional voiceover must not prevent the episode export');
}

{
  const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
  let rendered = false;
  await assert.rejects(
    () => runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes: scenes.slice(0, 1) }),
      renderVideo: async () => { rendered = true; return makeVideo(20); },
    }),
    /nicht alle Filmszenen bestätigt/,
  );
  assert.equal(rendered, false, 'ZERO must never render a project after the server drops a scene');
}

{
  const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
  let rendered = false;
  await assert.rejects(
    () => runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes: scenes.map((scene, index) => ({ ...scene, durationSec: index === 0 ? 19 : scene.durationSec })) }),
      renderVideo: async () => { rendered = true; return makeVideo(39); },
    }),
    /Filmlänge verändert/,
  );
  assert.equal(rendered, false, 'ZERO must never render a timeline whose persisted duration changed');
}

{
  const project = makeProject([]);
  await assert.rejects(
    () => runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async () => makeVideo(0),
    }),
    /keinen gültigen Szenenplan/,
  );
}

{
  const project = makeProject([makeScene(1, 1200)]);
  await assert.rejects(
    () => runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async () => makeVideo(1201),
    }),
    /20-Minuten-Limit/,
  );
}


{
  const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
  let generated = 0;
  let saved = 0;
  let renderCount = 0;
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  const clipUrl = URL.createObjectURL(new Blob(['one generated Wan clip']));
  try {
    const result = await runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      generateVideoClip: async (_scene, projectId) => {
        generated += 1;
        assert.equal(projectId, project.id);
        return clipUrl;
      },
      saveVideoClip: async (projectId, sceneId, blob) => {
        saved += 1;
        assert.equal(projectId, project.id);
        assert.equal(sceneId, 'scene-1');
        assert.ok(blob.size > 0);
        return { serverPersisted: false };
      },
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async (renderProject) => {
        renderCount += 1;
        assert.ok(renderProject.scenes.every((scene) => !scene.videoUrl),
          'a clip without confirmed server persistence must never enter the render');
        return makeVideo(40);
      },
    });
    assert.equal(generated, 1, 'a media upload failure must not trigger another Wan generation');
    assert.equal(saved, 1, 'the generated clip is saved once without retrying GPU inference');
    assert.equal(renderCount, 1, 'storyboard fallback still completes the episode');
    assert.ok(result.warnings.some((warning) => warning.includes('Dauerhafte Serverspeicherung')));
    assert.deepEqual(revoked, [clipUrl], 'temporary object URL is revoked after fallback rendering');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
}

{
  const project = makeProject([makeScene(1, 20)]);
  const controller = new AbortController();
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  const clipUrl = URL.createObjectURL(new Blob(['temporary clip cancelled during generation']));
  let saved = false;
  try {
    await assert.rejects(() => runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      generateVideoClip: async () => {
        controller.abort();
        return clipUrl;
      },
      saveProject: async (_id, scenes) => { saved = true; return { ...project, scenes }; },
      renderVideo: async () => { throw new Error('render must not run after cancellation'); },
    }, undefined, controller.signal), (error: Error) => error.name === 'AbortError');
    assert.deepEqual(revoked, [clipUrl], 'a clip returned during cancellation must be revoked');
    assert.equal(saved, false, 'cancelled production must not continue to project save');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
}

{
  const project = makeProject([makeScene(1, 1200)]);
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async () => makeVideo(1200),
  });
  assert.equal(result.video.durationSec, 1200, 'the exact 20-minute maximum is accepted');
}

{
  const project = makeProject([makeScene(1, 20)]);
  const controller = new AbortController();
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  try {
    await assert.rejects(() => runAutonomousFilmProduction({
      createDraft: async (signal) => {
        assert.equal(signal, controller.signal, 'abort signal is propagated to the draft request');
        return { project };
      },
      generateVoiceover: async (_scene, signal) => {
        assert.equal(signal, controller.signal, 'abort signal is propagated to voice generation');
        return { audioDataUrl: 'data:audio/wav;base64,AAAA' };
      },
      saveProject: async (_id, scenes, signal) => {
        assert.equal(signal, controller.signal, 'abort signal is propagated to project persistence');
        return { ...project, scenes };
      },
      renderVideo: async (_project, _progress, signal) => {
        assert.equal(signal, controller.signal);
        controller.abort();
        return makeVideo(20);
      },
    }, undefined, controller.signal), (error: Error) => error.name === 'AbortError');
    assert.deepEqual(revoked, ['blob:zero-test-video'], 'a completed compositor Blob URL is revoked when cancellation wins immediately after render');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
}

{
  const project = makeProject([makeScene(1, 20)]);
  const controller = new AbortController();
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  try {
    await assert.rejects(() => runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async () => ({ ...makeVideo(20), videoUrl: 'blob:abort-from-complete-progress' }),
    }, (progress) => {
      if (progress.stage === 'complete') controller.abort(new DOMException('abort from final progress observer', 'AbortError'));
    }, controller.signal), (error: Error) => error.name === 'AbortError');
    assert.deepEqual(revoked, ['blob:abort-from-complete-progress'],
      'abort synchronously triggered by the completion observer prevents URL transfer and revokes exactly once');
  } finally { URL.revokeObjectURL = originalRevoke; }
}
{
  const project = makeProject([makeScene(1, 20)]);
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  try {
    const result = await runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async () => ({ ...makeVideo(20), videoUrl: 'blob:successful-preview-owner' }),
    });
    assert.equal(result.video.videoUrl, 'blob:successful-preview-owner');
    assert.deepEqual(revoked, [], 'successful pipeline transfers preview URL ownership to the caller');
  } finally { URL.revokeObjectURL = originalRevoke; }
}


{
  const project = makeProject([makeScene(1, 20)]);
  await assert.rejects(() => runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async () => ({ ...makeVideo(20), videoDecodeVerified: false }),
  }), /nicht vollständig validiert/);
}
{
  const project = makeProject([makeScene(1, 20)]);
  await assert.rejects(() => runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async () => ({ ...makeVideo(20), blob: undefined }),
  }), /nicht vollständig validiert/);
}

{
  const project = makeProject([makeScene(1, 20)]);
  await assert.rejects(() => runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
    saveProject: async (_id, scenes) => ({ ...project, scenes }),
    renderVideo: async () => ({ ...makeVideo(20), audioTrackMetadataVerified: false }),
  }), /nicht vollständig validiert/);
}

{
  const project = makeProject([makeScene(1, 20)]);
  const controller = new AbortController();
  const render = deferred<ReturnType<typeof makeVideo>>();
  const renderStarted = deferred<void>();
  const nativeShare = deferred<void>();
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  const shareBlob = new Blob(['native-share-retained-after-render-abort'], { type: 'video/mp4' });
  const video = { ...makeVideo(20), blob: shareBlob, videoUrl: 'blob:late-render-after-abort' };
  const nativePayload = { blob: shareBlob };
  const shareCompletion = nativeShare.promise;
  try {
    const production = runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async () => { renderStarted.resolve(); return render.promise; },
    }, undefined, controller.signal);

    await renderStarted.promise;
    // Model renderer completion after it has already created its Blob/URL,
    // while Safari's native share still holds the same Blob reference.
    controller.abort();
    render.resolve(video);
    await assert.rejects(production, (error: Error) => error.name === 'AbortError');
    assert.deepEqual(revoked, ['blob:late-render-after-abort'],
      'a render that resolves after cancellation transfers no URL and is revoked exactly once');
    assert.equal(await nativePayload.blob.text(), 'native-share-retained-after-render-abort',
      'revoking the preview URL never invalidates a Blob retained by native share');
    assert.equal(shareCompletion instanceof Promise, true);
    nativeShare.resolve();
    await shareCompletion;
    assert.deepEqual(revoked, ['blob:late-render-after-abort'],
      'native share settlement does not cause a second revocation of the pipeline URL');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
}

{
  const project = makeProject([makeScene(1, 20)]);
  const controller = new AbortController();
  const render = deferred<ReturnType<typeof makeVideo>>();
  const renderStarted = deferred<void>();
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = ((url: string) => { revoked.push(url); }) as typeof URL.revokeObjectURL;
  let progressAfterAbort = 0;
  try {
    const production = runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async (_project, onProgress) => {
        renderStarted.resolve();
        render.promise.then(() => onProgress(99, 'late renderer progress'));
        return render.promise;
      },
    }, (item) => { if (item.label === 'late renderer progress') progressAfterAbort += 1; }, controller.signal);
    await renderStarted.promise;
    controller.abort();
    render.resolve({ ...makeVideo(20), videoUrl: 'blob:unmounted-late-render' });
    await assert.rejects(production, (error: Error) => error.name === 'AbortError');
    await Promise.resolve();
    assert.equal(progressAfterAbort, 0, 'late renderer progress is ignored after abort/unmount');
    assert.deepEqual(revoked, ['blob:unmounted-late-render'], 'late render URL is released exactly once');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
}

{
  const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
  const clipUrl = URL.createObjectURL(new Blob(['clip'], { type: 'video/mp4' }));
  const originalRevoke = URL.revokeObjectURL;
  const revoked: string[] = [];
  URL.revokeObjectURL = (url: string) => { revoked.push(url); originalRevoke(url); };
  try {
    await assert.rejects(runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: async () => ({ audioDataUrl: 'data:audio/wav;base64,AAAA' }),
      generateVideoClip: async () => clipUrl,
      saveVideoClip: async () => ({ serverPersisted: true }),
      saveProject: async () => { throw new Error('unexpected save'); },
      renderVideo: async () => { throw new Error('unexpected render'); },
    }, (progress) => {
      if (progress.stage === 'video' && progress.percent === 68) {
        throw new Error('progress observer failed');
      }
    }), /progress observer failed/);
    assert.deepEqual(revoked, [clipUrl]);
  } finally {
    URL.revokeObjectURL = originalRevoke;
    if (!revoked.includes(clipUrl)) originalRevoke(clipUrl);
  }
}

{
  for (const enabled of [false, true]) {
    const project = makeProject([makeScene(1, 20), makeScene(2, 20)]);
    let requests = 0;
    const result = await runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      generateVoiceover: enabled ? async () => { requests++; throw new Error('Piper unavailable'); } : undefined,
      stopVoiceoversAfterError: () => true,
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async (saved) => {
        assert.ok(saved.scenes.every(scene => !scene.audioDataUrl));
        return { ...makeVideo(40), hasAudioTrack: false, browserAudioTrackDetected: false };
      },
    });
    assert.equal(requests, enabled ? 1 : 0);
    assert.equal(result.voiceoversReady, 0);
    assert.equal(result.video.durationSec, 40);
  }
}

{
  const project: StudioProject = {
    ...makeProject([
      { ...makeScene(1, 3.6), audioDataUrl: 'data:audio/wav;base64,AAAA' },
      { ...makeScene(2, 2.6), audioDataUrl: 'data:audio/wav;base64,AAAB' },
    ]),
    status: 'Schnittbereit',
  };
  const archived = '/api/projects/project-test/videos/archived';
  const newClip = '/api/projects/project-test/videos/new';
  const stages: string[] = [];
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    resumeSavedProject: true,
    requireVoiceover: true,
    generateVoiceover: async () => { throw new Error('Stored narration should be reused'); },
    measureVoiceDuration: async () => { assert.fail('Stored narration timing should be reused'); },
    saveProject: async () => { assert.fail('An unchanged cut should not be saved again'); },
    prepareFullClips: (saved, progress, signal) => prepareFullSceneClips(saved.scenes, {
      findArchived: async scene => scene.id === 'scene-1' ? archived : undefined,
      generate: async (scene, duration, previous) => {
        assert.equal(scene.id, 'scene-2');
        assert.equal(duration, 2.6);
        assert.equal(previous.get('scene-1'), archived);
        stages.push('generate');
        return new Blob(['mock source clip'], { type: 'video/mp4' });
      },
      measure: async () => 2.6,
      archive: async () => { stages.push('archive'); return newClip; },
    }, progress, signal),
    renderVideo: async saved => {
      stages.push('render');
      assert.deepEqual(saved.scenes.map(({ id, durationSec, videoUrl }) => ({ id, durationSec, videoUrl })), [
        { id: 'scene-1', durationSec: 3.6, videoUrl: archived },
        { id: 'scene-2', durationSec: 2.6, videoUrl: newClip },
      ]);
      return { ...makeVideo(148 / 24), fullSceneClipsUsed: true };
    },
  });
  assert.deepEqual(stages, ['generate', 'archive', 'render']);
  assert.equal(result.video.fullSceneClipsUsed, true);
}

{
  const project = makeProject([{ ...makeScene(1, 10), audioDataUrl: 'data:audio/wav;base64,AAAA' }]);
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    measureVoiceDuration: async () => 10.8,
    saveProject: async (_id, scenes) => {
      assert.equal(scenes[0].durationSec, 10, 'narration cannot make the full-clip timeline exceed the provider limit');
      return { ...project, scenes };
    },
    prepareFullClips: async () => new Map([['scene-1', '/api/projects/project-test/videos/archived']]),
    renderVideo: async () => ({ ...makeVideo(10), fullSceneClipsUsed: true }),
  });
  assert.equal(result.video.durationSec, 10);
}

{
  const project: StudioProject = {
    ...makeProject([makeScene(1, 3.6), { ...makeScene(2, 2.6), videoUrl: 'blob:stale' }]),
    status: 'Schnittbereit',
  };
  const archived = '/api/projects/project-test/videos/archived';
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    resumeSavedProject: true,
    generateVideoClip: async () => assert.fail('The local cut must not call a video provider'),
    saveProject: async () => assert.fail('The unchanged project must not be rewritten'),
    loadArchivedClips: async () => new Map([['scene-1', archived]]),
    renderVideo: async saved => {
      assert.deepEqual(saved.scenes.map(s => [s.durationSec, s.videoUrl]), [[3.6, archived], [2.6, undefined]]);
      return makeVideo(148 / 24);
    },
  });
  assert.ok(result.warnings.some(warning => warning.includes('1 von 2 Szenen')));
  assert.equal(result.video.fullSceneClipsUsed, undefined);
}

{
  const originalVoice = 'data:audio/wav;base64,AAAA';
  const piperVoice = 'data:audio/wav;base64,BBBB';
  const project = { ...makeProject([{ ...makeScene(1, 10), audioDataUrl: originalVoice }]), status: 'Schnittbereit' as const };
  const archive = '/api/projects/project-test/videos/archived';
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    preferredVoice: 'piper',
    preserveProject: true,
    requireVoiceover: true,
    generateVoiceover: async () => ({ audioDataUrl: piperVoice }),
    saveProject: async () => assert.fail('Alternate takes must not overwrite saved scene audio'),
    loadArchivedClips: async () => new Map([['scene-1', archive]]),
    renderVideo: async saved => {
      assert.equal(saved.scenes[0].audioDataUrl, piperVoice);
      assert.equal(saved.scenes[0].videoUrl, archive);
      assert.equal(saved.scenes[0].durationSec, 10);
      return makeVideo(10);
    },
  });
  assert.equal(result.project.scenes[0].audioDataUrl, originalVoice);
}

console.log('Film production pipeline tests passed: autonomous order, durable clip storage, archive-to-render handoff, alternate narration, local mixed cut, upload-failure fallback, cleanup and hard 1200s cap.');

{
  const rejectedTake = 'data:audio/wav;base64,AAAAAA==';
  let saved = makeProject([makeScene(1, 15), { ...makeScene(2, 15), audioDataUrl: rejectedTake }]);
  const audioDataUrl = 'data:audio/wav;base64,AAAA';
  const validateVoiceover = async (url: string) => url !== rejectedTake;
  const requested: number[] = [];
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project: saved }),
    requireVoiceover: true,
    validateVoiceover,
    generateVoiceover: async (scene) => {
      requested.push(scene.index);
      if (scene.index === 2) throw new Error('Free-Tier-Kontingent erschöpft');
      return { audioDataUrl };
    },
    savePartialVoiceovers: async (id, scenes) => {
      assert.equal(id, saved.id);
      saved = { ...saved, scenes, status: 'In Produktion' };
    },
    saveProject: async () => assert.fail('Ein Teilergebnis ist noch kein vollständiger Schnitt.'),
    renderVideo: async () => assert.fail('Eine fehlende Pflichtaufnahme unterbindet den Export.'),
  }), /Fertige Aufnahmen sind gespeichert/);
  assert.equal(saved.scenes[0].audioDataUrl, audioDataUrl);
  assert.equal(saved.scenes[1].audioDataUrl, rejectedTake);
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project: saved }),
    resumeSavedProject: true,
    requireVoiceover: true,
    validateVoiceover,
    generateVoiceover: async (scene) => {
      requested.push(scene.index);
      return { audioDataUrl };
    },
    saveProject: async (_id, scenes) => ({ ...saved, scenes, status: 'Schnittbereit' }),
    renderVideo: async () => makeVideo(30),
  });
  assert.deepEqual(requested, [1, 2, 2]);
  assert.equal(result.voiceoversReady, 2);
}

{
  const project = makeProject([makeScene(1, 8)]);
  let requested = false;
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => ({ ...project, scenes: scenes.map(scene => ({ ...scene, videoPrompt: 'Changed by persistence' })) }),
    prepareFullClips: async () => { requested = true; return new Map(); },
    renderVideo: async () => assert.fail('Changed visual direction must stop before export'),
  }), /Bild-, Bewegungs- oder Tonregie/);
  assert.equal(requested, false);
}


// A synchronous progress observer may cancel before the next external operation.
for (const stage of ['script', 'video', 'saving', 'rendering'] as const) {
  const controller = new AbortController();
  const project = makeProject([makeScene(1, 8)]);
  const calls: string[] = [];
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => { calls.push('script'); return { project }; },
    generateVideoClip: async () => { calls.push('video'); return null; },
    saveProject: async (_id, scenes) => { calls.push('saving'); return { ...project, scenes }; },
    renderVideo: async () => { calls.push('rendering'); return makeVideo(8); },
  }, progress => {
    if (progress.stage === stage) controller.abort();
  }, controller.signal), error => error instanceof Error && error.name === 'AbortError');
  assert.deepEqual(calls, ['script', 'video', 'saving', 'rendering'].slice(0, ['script', 'video', 'saving', 'rendering'].indexOf(stage)),
    `Aborted ${stage} must not start another external operation`);
}


{
  const project = makeProject([makeScene(1, 8)]);
  // A full clip cut may only consume confirmed project-archive references,
  // not temporary blobs, external providers or another project's media.
  for (const url of ['blob:temporary', 'https://example.invalid/clip.mp4',
    '/api/projects/other/videos/archived', '/api/projects/project-test/videos/../archived',
    '/api/projects/project-test/videos/archived?token=secret']) {
    let rendered = false;
    await assert.rejects(runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      prepareFullClips: async () => new Map([['scene-1', url]]),
      renderVideo: async () => { rendered = true; return { ...makeVideo(8), fullSceneClipsUsed: true }; },
    }), /KI-Clip-Abdeckung unvollständig/);
    assert.equal(rendered, false);
  }
}

// Persistence receives mutable DTOs; its response must not redefine the intended cut.
for (const [label, mutate, expectedError] of [
  ['index', (scenes: FilmScene[]) => { scenes[0].index = 7; }, /Szenenreihenfolge/],
  ['duration', (scenes: FilmScene[]) => { scenes[0].durationSec = 9; }, /Filmlänge verändert/],
  ['direction', (scenes: FilmScene[]) => { scenes[0].videoPrompt = 'Unexpected direction'; }, /Bild-, Bewegungs- oder Tonregie/],
  ['cast', (scenes: FilmScene[]) => { scenes[0].characterIds.push('unexpected-actor'); }, /Bild-, Bewegungs- oder Tonregie/],
] as const) test(`persisted scene ${label} cannot mutate the intended cut`, async () => {
  const project = makeProject([makeScene(1, 8)]);
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => { mutate(scenes); return { ...project, scenes }; },
    prepareFullClips: async () => assert.fail('Changed persisted cut must not request clips'),
    renderVideo: async () => assert.fail('Changed persisted cut must not render'),
  }), expectedError);
  assert.deepEqual(project.scenes[0].characterIds, [], 'persistence input cannot mutate the original cast');
});

// A renderer declaring MP4 cannot hand off a Blob with a contradictory media type.
for (const type of ['video/webm', 'audio/mp4']) test(`MP4 render rejects contradictory ${type} Blob`, async () => {
  const project = makeProject([makeScene(1, 8)]);
  const blob = new Blob(['fixture'], { type });
  const videoUrl = URL.createObjectURL(blob);
  try {
    await assert.rejects(runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      saveProject: async (_id, scenes) => ({ ...project, scenes }),
      renderVideo: async () => ({ ...makeVideo(8), blob, videoUrl, sizeBytes: blob.size }),
    }), /MIME-Typ/);
    await assert.rejects(fetch(videoUrl), 'rejected render must release its owned Blob URL');
  } finally { URL.revokeObjectURL(videoUrl); }
});

test('archive cut keeps unique project clips and falls back for foreign or ambiguous claims', async () => {
  const project = { ...makeProject([1, 2, 3, 4].map(index => makeScene(index, 2))), status: 'Schnittbereit' as const };
  const shared = '/api/projects/project-test/videos/ambiguous';
  const verified = '/api/projects/project-test/videos/verified';
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    resumeSavedProject: true,
    saveProject: async () => assert.fail('an archive cut must preserve the project'),
    generateVideoClip: async () => assert.fail('an archive cut must not request new clips'),
    loadArchivedClips: async () => new Map([
      ['scene-1', '/api/projects/other/videos/foreign'], ['scene-2', shared],
      ['scene-3', shared], ['scene-4', verified], ['unknown-scene', verified],
    ]),
    renderVideo: async saved => {
      assert.deepEqual(saved.scenes.map(scene => scene.videoUrl), [undefined, undefined, undefined, verified]);
      return makeVideo(8);
    },
  });
  assert.ok(result.warnings.some(warning => warning.includes('3 von 4 Szenen')));
  URL.revokeObjectURL(result.video.videoUrl);
});

test('persisted export settings cannot drift before animation or rendering', async () => {
  const { resolveProductionSpecification } = await import('../lib/productionSpecification.ts');
  const project = {
    ...makeProject([makeScene(1, 8)]),
    productionSpecification: resolveProductionSpecification('80 Sekunden im Querformat mit 720p'),
  };
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => ({ ...project, scenes, productionSpecification: undefined }),
    prepareFullClips: async () => assert.fail('output drift must block animation'),
    renderVideo: async () => assert.fail('output drift must block export'),
  }), /Ausgabeformat/);
});

test('sub-millisecond save drift cannot move a whole video frame before animation', async () => {
  const project = makeProject([makeScene(1, 5), makeScene(2, 5)]);
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => ({ ...project, scenes: scenes.map((scene, i) => ({
      ...scene, durationSec: i === 0 ? 4.9995 : 5.0005,
    })) }),
    prepareFullClips: async () => assert.fail('shifted frame boundary must block clip production'),
    renderVideo: async () => assert.fail('shifted frame boundary must block export'),
  }), /Framegrenzen/);
});

test('reported export duration must match the confirmed CFR timeline', async () => {
  const project = makeProject([makeScene(1, 3.6), makeScene(2, 2.6)]);
  const services = {
    createDraft: async () => ({ project }),
    saveProject: async (_id: string, scenes: FilmScene[]) => ({ ...project, scenes }),
  };
  const expected = 148 / 24;
  for (const reported of [147 / 24, 149 / 24, 6.2]) {
    const blob = new Blob(['renderer duration fixture']);
    const videoUrl = URL.createObjectURL(blob);
    try {
      await assert.rejects(runAutonomousFilmProduction({
        ...services,
        renderVideo: async () => ({ ...makeVideo(reported), blob, videoUrl, sizeBytes: blob.size }),
      }), /Filmlänge/);
      await assert.rejects(fetch(videoUrl), 'rejected output must release the URL');
    } finally { URL.revokeObjectURL(videoUrl); }
  }
  const accepted = await runAutonomousFilmProduction({
    ...services, renderVideo: async () => makeVideo(expected),
  });
  assert.equal(accepted.video.durationSec, expected);
  URL.revokeObjectURL(accepted.video.videoUrl);
});

test('saved production handoff preserves original direction, cast, model and reference consent', async () => {
  const { resolveProductionSpecification } = await import('../lib/productionSpecification.ts');
  const project: StudioProject = {
    ...makeProject([makeScene(1, 8)]), characterIds: ['elias'], directorMode: 'ltx-full', directorVoice: 'qwen',
    directorInput: { idea: '20 Sekunden lippensynchron animiert.', characterId: 'elias', offlineOnly: false,
      generateImages: true, roleDialogue: true, mixProjectMusic: false, sendClipReferences: true, sendAudioReferences: true },
    productionSpecification: resolveProductionSpecification('20 Sekunden Anime auf Deutsch'),
  };
  const changes: Partial<StudioProject>[] = [
    { genre: 'Comedy' }, { characterIds: ['mara'] }, { directorMode: 'storyboard' }, { directorVoice: 'piper' },
    { directorLocalRoleFallback: true }, { directorInput: undefined },
    { directorInput: { ...project.directorInput!, idea: 'Ohne Lippenanimation.' } },
    { directorInput: { ...project.directorInput!, sendAudioReferences: false } },
    { directorInput: { ...project.directorInput!, lipSyncScopeVersion: 1 } },
    { directorInput: { ...project.directorInput!, allowOwnServerCpuMp4: true } },
    { productionSpecification: { ...project.productionSpecification!, styles: ['cartoon'] } },
    { productionSpecification: { ...project.productionSpecification!, language: 'en' } },
  ];
  for (const change of changes) {
    await assert.rejects(runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      saveProject: async (_id, scenes) => ({ ...project, ...change, scenes }),
      prepareFullClips: async () => assert.fail('changed production contract must stop new clip work'),
      renderVideo: async () => assert.fail('changed production contract must stop rendering'),
    }), /Produktionsauftrag/);
  }
});

test('production identity is captured before a persistence callback can mutate the original project', async () => {
  const project: StudioProject = { ...makeProject([makeScene(1, 8)]), directorVoice: 'qwen' };
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => { project.directorVoice = 'piper'; return { ...project, scenes }; },
    prepareFullClips: async () => assert.fail('mutation must stop new clip work'),
    renderVideo: async () => assert.fail('mutation must stop rendering'),
  }), /Produktionsauftrag/);
});

test('ordinary persistence revisions and equivalent absent optional flags remain compatible', async () => {
  const project: StudioProject = { ...makeProject([makeScene(1, 8)]), directorInput: {
    idea: 'Film', characterId: '', offlineOnly: true, generateImages: false, roleDialogue: false, mixProjectMusic: false,
  } };
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => ({ ...project, scenes, version: 2, status: 'Schnittbereit', targetDurationSec: 8,
      directorLocalRoleFallback: false, directorInput: { ...project.directorInput!, sendClipReferences: false,
        sendAudioReferences: false, allowOwnServerCpuMp4: false } }),
    renderVideo: async () => makeVideo(8),
  });
  assert.equal(result.project.version, 2);
});


test('started strict clip cut keeps exact saved timing when only missing speech is completed',async()=>{
 const project:StudioProject={...makeProject([
  {...makeScene(1,8.25),audioDataUrl:'data:audio/wav;base64,AAAA'},
  makeScene(2,7.75),
 ]),status:'In Produktion'};
 const events:string[]=[];
 const result=await runAutonomousFilmProduction({
  createDraft:async()=>({project,preserveClipTiming:true}),resumeSavedProject:true,requireVoiceover:true,
  generateVoiceover:async scene=>{assert.equal(scene.id,'scene-2');events.push('voice');return {audioDataUrl:'data:audio/wav;base64,AAAB',modelUsed:'free-tts'};},
  measureVoiceDuration:async()=>assert.fail('started cut cannot redistribute timing'),
  saveProject:async(_id,scenes)=>{events.push('save');assert.deepEqual(scenes.map(s=>s.durationSec),[8.25,7.75]);return {...project,scenes};},
  prepareFullClips:async saved=>{events.push('clips');assert.deepEqual(saved.scenes.map(s=>s.durationSec),[8.25,7.75]);return new Map(saved.scenes.map(s=>[s.id,'/api/projects/project-test/videos/'+s.id]));},
  renderVideo:async()=>{events.push('render');return {...makeVideo(16),fullSceneClipsUsed:true};}
 });
 assert.deepEqual(events,['voice','save','clips','render']);assert.match(result.warnings.join(' '),/Schnittgrenzen bleiben erhalten/);
});

test('persistence cannot rewrite an accepted cast clock through shared nested scene metadata', async () => {
  const { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } = await import('../lib/sceneSpeech.ts');
  const scene = makeScene(1, 8);
  scene.speechTurns = [{ speakerId: 'mara', text: 'Hallo.' }, { speakerId: 'elias', text: 'Guten Abend.' }];
  scene.characterIds = ['mara', 'elias'];
  scene.audioDataUrl = 'data:audio/wav;base64,YQ==';
  scene.voiceover = { modelId: CAST_VOICE_MODEL, sourceText: sceneSpeechText(scene), castSignature: castSpeechSignature(scene.speechTurns),
    castTimeline: { version: 1, sampleRate: 8000, totalSamples: 6400, audioDigest: 'a'.repeat(64), spans: [
      { speakerId: 'mara', startSample: 0, endSample: 3000 }, { speakerId: 'elias', startSample: 3200, endSample: 6400 },
    ] } };
  const project = makeProject([scene]);
  let clipRequests = 0, renders = 0;
  await assert.rejects(runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => {
      scenes[0].voiceover!.castTimeline!.spans[0].endSample = 3100;
      return { ...project, scenes };
    },
    prepareFullClips: async () => { clipRequests++; return new Map([[scene.id, '/api/projects/project-test/videos/existing']]); },
    renderVideo: async () => { renders++; return { ...makeVideo(8), fullSceneClipsUsed: true }; },
  }), /Stimmenidentit/);
  assert.equal(clipRequests, 0);
  assert.equal(renders, 0);
  assert.equal(scene.voiceover.castTimeline!.spans[0].endSample, 3000, 'original speaker boundary must remain unchanged');
});

test('saved production cannot change the confirmed project ID or known owner, even through in-place mutation', async () => {
  for (const change of [{ id: 'foreign-project' }, { ownerId: 'foreign-owner' }, { ownerId: undefined }]) {
    const project = { ...makeProject([makeScene(1, 8)]), ownerId: 'owner-a' };
    let renders = 0;
    await assert.rejects(runAutonomousFilmProduction({
      createDraft: async () => ({ project }),
      saveProject: async (_id, scenes) => { Object.assign(project, change); return { ...project, scenes }; },
      renderVideo: async () => { renders++; return makeVideo(8); },
    }), /anderes Filmprojekt|Eigent.mer/);
    assert.equal(renders, 0);
  }
});

test('legacy project without owner can receive its server-assigned owner during persistence', async () => {
  const project = makeProject([makeScene(1, 8)]);
  const result = await runAutonomousFilmProduction({
    createDraft: async () => ({ project }),
    saveProject: async (_id, scenes) => ({ ...project, scenes, ownerId: 'assigned-owner' }),
    renderVideo: async () => makeVideo(8),
  });
  assert.equal(result.project.ownerId, 'assigned-owner');
});

test('post-render revision or archive failure releases the unpublished MP4 and never reports completion',async()=>{
  const project={...makeProject([makeScene(1,8)]),ownerId:'owner'};
  const clips=new Map([['scene-1','/api/projects/project-test/videos/archived']]);
  for(const mode of ['stale','cancel','ok']){
    const controller=new AbortController();
    const blob=new Blob(['verified test MP4'],{type:'video/mp4'}),videoUrl=URL.createObjectURL(blob);
    const events:string[]=[];
    try{
      const task=runAutonomousFilmProduction({
        createDraft:async()=>({project}),saveProject:async(_id,scenes)=>({...project,scenes}),
        prepareFullClips:async()=>clips,
        renderVideo:async()=>{events.push('render');return {...makeVideo(8),blob,sizeBytes:blob.size,videoUrl,fullSceneClipsUsed:true};},
        confirmRenderedProject:async(saved,confirmed)=>{
          events.push('confirm');assert.equal(saved.ownerId,'owner');assert.deepEqual(confirmed,clips);assert.notEqual(confirmed,clips);
          if(mode==='stale')throw Error('archive changed');
          if(mode==='cancel')controller.abort();
        },
      },progress=>{if(progress.stage==='complete')events.push('complete');},controller.signal);
      if(mode==='ok'){
        assert.equal((await task).video.videoUrl,videoUrl);assert.deepEqual(events,['render','confirm','complete']);
        assert.equal((await fetch(videoUrl)).ok,true);
      }else{
        await assert.rejects(task,mode==='stale'?/archive changed/:{name:'AbortError'});
        assert.deepEqual(events,['render','confirm']);await assert.rejects(fetch(videoUrl));
      }
    }finally{URL.revokeObjectURL(videoUrl);}
  }
});


test('exact completed-cut recovery is read-only and refuses voice substitution',async()=>{
  const scene={...makeScene(1,8),audioDataUrl:'data:audio/wav;base64,AAAA'};
  const project={...makeProject([scene]),ownerId:'owner',status:'Exportiert' as const};
  const clips=new Map([[scene.id,'/api/projects/project-test/videos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']]);
  let reviewed=0,rendered=0,confirmed=0;
  const services={
    createDraft:async()=>({project,exactArchivedRecovery:true}),resumeSavedProject:true,requireVoiceover:true,
    generateVoiceover:async()=>assert.fail('no new voice'),saveProject:async()=>assert.fail('no project update'),
    saveVoiceCheckpoint:async()=>assert.fail('no new voice checkpoint'),savePartialVoiceovers:async()=>assert.fail('no partial write'),
    validateVoiceover:async()=>true,measureVoiceDuration:async()=>assert.fail('no timeline change'),
    prepareFullClips:async()=>{reviewed++;return clips;},
    renderVideo:async(p:StudioProject)=>{rendered++;assert.equal(p.scenes[0].audioDataUrl,scene.audioDataUrl);assert.equal(p.scenes[0].videoUrl,clips.get(scene.id));return {...makeVideo(8),fullSceneClipsUsed:true};},
    confirmRenderedProject:async()=>{confirmed++;},
  };
  const result=await runAutonomousFilmProduction(services);
  assert.equal(result.project,project);assert.deepEqual([reviewed,rendered,confirmed],[1,1,1]);
  await assert.rejects(runAutonomousFilmProduction({...services,validateVoiceover:async()=>false}),/Stimme|Sprachaufnahme|Tonspur/);
  await assert.rejects(runAutonomousFilmProduction({...services,confirmRenderedProject:undefined}),/bestaetigte Archiv/);
  assert.deepEqual([reviewed,rendered,confirmed],[1,1,1]);
});

test('exact recovery agent rejects a renderer that omits or changes the saved audio proof before publication', async()=>{
  const scene={...makeScene(1,8),audioDataUrl:'data:audio/wav;base64,AAAA'};
  const project={...makeProject([scene]),ownerId:'owner',status:'Exportiert' as const};
  const exactSourceAudio={format:1 as const,projectId:project.id,includeVoices:true,voices:[{sceneId:scene.id,sha256:'a'.repeat(64),sizeBytes:3,speechSha256:'b'.repeat(64)}],music:null};
  const clips=new Map([[scene.id,'/api/projects/project-test/videos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']]);
  for(const mode of ['missing','changed','confirmed']){
    const blob=new Blob(['verified test MP4'],{type:'video/mp4'}),videoUrl=URL.createObjectURL(blob);
    const events:string[]=[];
    try{
      const task=runAutonomousFilmProduction({
        createDraft:async()=>({project,exactArchivedRecovery:true,exactSourceAudio}),resumeSavedProject:true,requireVoiceover:true,
        generateVoiceover:async()=>assert.fail('no synthesis'),saveProject:async()=>assert.fail('no write'),validateVoiceover:async()=>true,
        prepareFullClips:async()=>clips,
        renderVideo:async()=>({...makeVideo(8),blob,sizeBytes:blob.size,videoUrl,fullSceneClipsUsed:true,
          sourceAudioProvenance:mode==='missing'?undefined:mode==='changed'?{...exactSourceAudio,voices:[{...exactSourceAudio.voices[0],sha256:'c'.repeat(64)}]}:exactSourceAudio}),
        confirmRenderedProject:async()=>{events.push('confirm');},
      },progress=>{if(progress.stage==='complete')events.push('complete');});
      if(mode==='confirmed'){
        assert.equal((await task).video.videoUrl,videoUrl); assert.deepEqual(events,['confirm','complete']);
      }else{
        await assert.rejects(task,/Tonspur-Nachweis/); assert.deepEqual(events,[]); await assert.rejects(fetch(videoUrl));
      }
    }finally{URL.revokeObjectURL(videoUrl);}
  }
});
