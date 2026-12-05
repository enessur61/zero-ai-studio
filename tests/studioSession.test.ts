import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STUDIO_SESSION_PREFIX, readStudioDraft, writeStudioDraft, saveFilmCheckpoint, recoverFilmCheckpoint, clearStudioSession, rememberFilmProject, restoreRememberedFilmProject, clearRememberedFilmProject, retainVisitedStudio, shouldKeepStudioMounted } from '../lib/studioSession.ts';
function memoryStorage(): Storage {
  const items = new Map<string,string>();
  return { get length() { return items.size; }, getItem: key => items.get(key) ?? null, setItem: (key,value) => { items.set(key,value); }, removeItem: key => { items.delete(key); }, key: i => [...items.keys()][i] ?? null, clear: () => { items.clear(); } };
}
test('film and chat drafts survive state reconstruction', () => {
  const storage = memoryStorage();
  assert.equal(writeStudioDraft(storage, 'film-idea', 'PROJECT ZERO'), true);
  writeStudioDraft(storage, 'film-duration', 95);
  writeStudioDraft(storage, 'brain-message', 'Hallo ZERO');
  assert.equal(readStudioDraft(storage, 'film-idea', ''), 'PROJECT ZERO');
  assert.equal(readStudioDraft<number>(storage, 'film-duration', 80), 95);
  assert.equal(readStudioDraft(storage, 'brain-message', ''), 'Hallo ZERO');
});
test('invalid storage content and denied storage fail safely', () => {
  const storage = memoryStorage();
  storage.setItem(STUDIO_SESSION_PREFIX+'film-duration', '1201');
  assert.equal(readStudioDraft<number>(storage, 'film-duration', 80, n => n >= 20 && n <= 1200), 80);
  storage.setItem(STUDIO_SESSION_PREFIX+'film-duration', '{bad');
  assert.equal(readStudioDraft<number>(storage, 'film-duration', 80), 80);
  assert.equal(readStudioDraft({getItem: () => { throw Error('denied'); }}, 'film-idea', 'fallback'), 'fallback');
  assert.equal(writeStudioDraft({setItem: () => { throw Error('quota'); }}, 'film-idea', 'text'), false);
});
test('recover only confirmed existing project IDs, no new job', () => {
  const storage = memoryStorage();
  saveFilmCheckpoint(storage, 'episode-1');
  assert.equal(recoverFilmCheckpoint(storage, ['episode-2','episode-1']), 'episode-1');
  assert.equal(recoverFilmCheckpoint(storage, ['episode-2']), '');
  assert.equal(recoverFilmCheckpoint(undefined, ['episode-1']), '');
});
test('navigation retains previously visited workspaces without eagerly mounting others', () => {
  let visited: string[] = ['home'];
  assert.equal(shouldKeepStudioMounted('home', visited, ['director']), false);
  visited = retainVisitedStudio(visited, 'director');
  visited = retainVisitedStudio(visited, 'models');
  assert.equal(shouldKeepStudioMounted('models', visited, ['director']), true);
  assert.equal(shouldKeepStudioMounted('director', visited, ['models']), true);
  visited = retainVisitedStudio(visited, 'brain');
  assert.equal(shouldKeepStudioMounted('automation', visited, ['brain','automation']), true);
  assert.equal(retainVisitedStudio(visited, 'director'), visited);
  assert.equal(shouldKeepStudioMounted('home', [], ['director']), false);
});
test('logout removes only studio session drafts and checkpoint', () => {
  const storage = memoryStorage();
  storage.setItem('unrelated', 'keep');
  saveFilmCheckpoint(storage, 'episode-1');
  writeStudioDraft(storage, 'film-idea', 'private');
  clearStudioSession(storage);
  assert.equal(storage.length, 1);
  assert.equal(storage.getItem('unrelated'), 'keep');
  assert.equal(recoverFilmCheckpoint(storage, ['episode-1']), '');
});

test('film pointer survives a new tab and is cleared on logout without touching job records', () => {
  const localStorage = memoryStorage();
  const mockWindow = { localStorage, sessionStorage: memoryStorage() };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: mockWindow });
  try {
    localStorage.setItem('zero:director-clip-job:v1:example', 'preserve');
    rememberFilmProject('episode-1');
    mockWindow.sessionStorage = memoryStorage();
    assert.equal(restoreRememberedFilmProject(['episode-1']), 'episode-1');
    assert.equal(restoreRememberedFilmProject(['episode-2']), '');
    clearRememberedFilmProject();
    assert.equal(restoreRememberedFilmProject(['episode-1']), '');
    assert.equal(localStorage.getItem('zero:director-clip-job:v1:example'), 'preserve');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
