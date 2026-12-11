import assert from 'node:assert/strict';
import { VideoObjectUrlRegistry } from '../lib/videoObjectUrlRegistry.ts';

function makeRegistry() {
  let nextId = 0;
  const revoked: string[] = [];
  const registry = new VideoObjectUrlRegistry({
    createObjectURL: () => `blob:zero-test-${++nextId}`,
    revokeObjectURL: (url) => { revoked.push(url); },
  });
  const create = (projectId: string, sceneId: string | undefined, kind: 'restored' | 'generated' | 'export') =>
    registry.create(new Blob(['video clip']), { projectId, sceneId, kind });
  return { registry, create, revoked };
}

// Project switch releases only restored URLs associated with the outgoing project.
{
  const { registry, create, revoked } = makeRegistry();
  const restoredOutgoing = create('project-a', 'scene-a', 'restored');
  registry.retainPreview(restoredOutgoing, 'wan-clip-preview', 'project-a', 'restored');
  const generatedOutgoing = create('project-a', 'scene-b', 'generated');
  const pendingImport = create('project-a', undefined, 'temporary');
  const restoredIncoming = create('project-b', 'scene-c', 'restored');
  assert.deepEqual(registry.releaseProjectRestored('project-a'), [restoredOutgoing]);
  assert.deepEqual(registry.releaseProjectRestored('project-a'), [], 'repeated project cleanup must not revoke a URL twice');
  assert.deepEqual(revoked, [restoredOutgoing]);
  assert.equal(registry.has(generatedOutgoing), true);
  assert.equal(registry.has(pendingImport), true, 'project switching does not prematurely revoke an in-flight image import URL');
  assert.equal(registry.has(restoredIncoming), true);
}

// Multiple scene clips are independent; shared URLs survive until their final scene reference is removed.
{
  const { registry, create, revoked } = makeRegistry();
  const first = create('project-a', 'scene-1', 'restored');
  const second = create('project-a', 'scene-2', 'restored');
  const shared = create('project-a', 'scene-3', 'restored');
  registry.register(shared, { projectId: 'project-a', sceneId: 'scene-4', kind: 'restored' });
  assert.equal(registry.releaseSceneReference(first, 'project-a', 'scene-1'), true);
  assert.deepEqual(revoked, [first]);
  assert.equal(registry.has(second), true);
  assert.equal(registry.releaseSceneReference(shared, 'project-a', 'scene-3'), true);
  assert.equal(registry.has(shared), true);
  registry.releaseSceneReference(shared, 'project-a', 'scene-4');
  registry.releaseSceneReference(second, 'project-a', 'scene-2');
  assert.deepEqual(new Set(revoked), new Set([first, shared, second]));
}

// Replacing the preview removes only its preview reference; the scene keeps the old URL alive.
{
  const { registry, create, revoked } = makeRegistry();
  const previous = create('project-a', 'scene-1', 'generated');
  registry.retainPreview(previous, 'wan-clip-preview', 'project-a', 'generated');
  const replacement = create('project-a', 'scene-1', 'generated');
  registry.retainPreview(replacement, 'wan-clip-preview', 'project-a', 'generated');
  assert.equal(registry.releasePreview(previous, 'wan-clip-preview'), true);
  assert.equal(registry.has(previous), true);
  registry.releaseSceneReference(previous, 'project-a', 'scene-1');
  assert.deepEqual(revoked, [previous]);
  assert.equal(registry.has(replacement), true);
  assert.equal(registry.releasePreview(replacement, 'wan-clip-preview'), true);
  assert.equal(registry.has(replacement), true);
}

// Unmount releases every URL owned by this Video Studio instance.
{
  const { registry, create, revoked } = makeRegistry();
  const restored = create('project-a', 'scene-1', 'restored');
  const generated = create('project-b', 'scene-2', 'generated');
  const exportUrl = create('project-b', undefined, 'export');
  const pendingImport = create('project-b', undefined, 'temporary');
  registry.retainPreview(exportUrl, 'export-preview', 'project-b', 'export');
  const released = registry.releaseAll();
  assert.deepEqual(new Set(released), new Set([restored, generated, exportUrl, pendingImport]));
  assert.deepEqual(new Set(revoked), new Set([restored, generated, exportUrl, pendingImport]));
  assert.deepEqual(registry.releaseAll(), [], 'repeated unmount cleanup has no URLs left to revoke');
  assert.equal(revoked.length, 4, 'releaseAll called twice still revokes each registered URL exactly once');
  assert.equal(registry.has(restored), false);
  assert.equal(registry.has(generated), false);
  assert.equal(registry.has(exportUrl), false);
  assert.equal(registry.has(pendingImport), false);
}

{
  const { registry, create, revoked } = makeRegistry();
  // Mirrors VideoStudioView's asynchronous scene restoration: the component
  // unmounts while loadSceneVideoClip is pending, then the late result creates
  // a URL and the inactive effect releases its scene reference.
  registry.releaseAll();
  const lateRestored = create('project-late', 'scene-late', 'restored');
  assert.equal(registry.has(lateRestored), true, 'late completion is registered even after the earlier unmount cleanup');
  assert.equal(registry.releaseSceneReference(lateRestored, 'project-late', 'scene-late'), true,
    'the inactive async effect can still release its late-created scene reference');
  assert.deepEqual(revoked, [lateRestored], 'late completion after unmount does not orphan a Blob URL');
  assert.deepEqual(registry.releaseAll(), [], 'a subsequent unmount remains idempotent');
}

{
  const { registry, create, revoked } = makeRegistry();
  const shared = create('project-a', 'scene-a', 'generated');
  registry.retainPreview(shared, 'preview-old-element', 'project-a', 'generated');
  registry.retainPreview(shared, 'preview-new-element', 'project-a', 'generated');
  assert.equal(registry.releasePreview(shared, 'preview-old-element'), true);
  assert.equal(registry.has(shared), true, 'old React preview cleanup cannot revoke a URL retained by the replacement element');
  assert.equal(registry.releasePreview(shared, 'preview-new-element'), true);
  assert.equal(registry.has(shared), true, 'scene ownership outlives both preview elements');
  assert.equal(registry.releaseSceneReference(shared, 'project-a', 'scene-a'), true);
  assert.deepEqual(revoked, [shared], 'final scene owner revokes the shared preview URL exactly once');
}


{
  const { registry, create, revoked } = makeRegistry();
  const aRestored = create('project-a', 'scene-a', 'restored');
  const aGenerated = create('project-a', 'scene-b', 'generated');
  registry.retainPreview(aGenerated, 'wan-clip-preview', 'project-a', 'generated');
  const bRestored = create('project-b', 'scene-a', 'restored');
  assert.deepEqual(new Set(registry.releaseProject('project-a')), new Set([aRestored, aGenerated]),
    'A→B releases restored and generated outgoing project URLs');
  assert.equal(registry.has(bRestored), true, 'project B ownership is unaffected by A cleanup');
  assert.deepEqual(registry.releaseProject('project-a'), [], 'repeated A cleanup is idempotent');
  registry.releaseProject('project-b');
  assert.deepEqual(new Set(revoked), new Set([aRestored, aGenerated, bRestored]));
}

{
  const { registry, create, revoked } = makeRegistry();
  const firstA = create('project-a', 'scene-a', 'restored');
  registry.retainPreview(firstA, 'wan-clip-preview', 'project-a', 'restored');
  registry.releaseProject('project-a');
  const projectB = create('project-b', 'scene-b', 'generated');
  registry.retainPreview(projectB, 'wan-clip-preview', 'project-b', 'generated');
  const secondA = create('project-a', 'scene-a', 'restored');
  assert.equal(registry.has(secondA), true, 'A→B→A can register a fresh A generation');
  assert.equal(registry.has(firstA), false, 'old A generation cannot leak into reselected A');
  assert.deepEqual(revoked, [firstA]);
  assert.equal(registry.has(projectB), true, 'returning to A does not release B');
  registry.releaseProject('project-b');
  registry.releaseProject('project-a');
}

{
  const { registry, revoked } = makeRegistry();
  assert.deepEqual(registry.getProjectUrls('project-a'), []);
  assert.deepEqual(registry.releaseProject('project-a'), []);
  assert.deepEqual(revoked, [], 'borrowed audio URLs remain outside Video Studio ownership');
}

console.log('Video object URL registry tests passed: project switch, multiple clips, preview replacement and unmount.');
