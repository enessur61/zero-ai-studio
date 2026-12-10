import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseUrl = new URL(process.env.ZERO_E2E_BASE_URL || 'http://127.0.0.1:4179');
const password = process.env.ZERO_E2E_PASSWORD;
assert.ok(password, 'ZERO_E2E_PASSWORD is required');

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const pageErrors = [];
const providerRequests = [];
let createdMemoryId = null;
let createdProjectId = null;
let createdAudioProjectId = null;

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // The browser test is deliberately offline except for the local ZERO server.
  // This prevents fonts, remote models, cloud inference, and accidental fallbacks.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseUrl.origin && url.pathname === '/api/audio/tts') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          audioDataUrl: 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAADoAw==',
          modelUsed: 'gemini-3.8-flash-lite-tts',
        }),
      });
      return;
    }
    if (url.origin !== baseUrl.origin) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === baseUrl.origin &&
        url.pathname !== '/api/audio/tts' && // locally fulfilled fixture; no provider request
        request.method() !== 'GET' &&
        /^\/api\/(image\/generate|audio\/tts|audio\/transcribe|music\/compose|film\/direct|brain\/chat|automation\/run|video\/engine\/jobs)$/.test(url.pathname)) {
      providerRequests.push({ method: request.method(), path: url.pathname });
    }
  });

  await page.goto(baseUrl.href, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Admin-Passwort').fill(password);
  await page.getByRole('button', { name: 'Sicher anmelden' }).click();
  await page.locator('main h1').filter({ hasText: 'BEYOND LIMITS' }).waitFor();
  const main = page.locator('main');
  const sidebar = page.locator('aside');
  let studio;

  // StudioPane renders a direct child of main; retained siblings use [hidden].
  // Scope non-role locators too, so hidden descriptions, inputs and media cannot
  // satisfy active-studio checks. Keep strict matching within the active pane.
  async function activeStudio(heading) {
    const pane = main.locator(':scope > div:not([hidden])').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
    await pane.getByRole('heading', { name: heading, exact: true }).waitFor();
    return pane;
  }

  async function openStudio(label, heading) {
    const tools = {
      'IMAGE STUDIO': 'Image Studio',
      'VIDEO STUDIO': 'Video & Editor',
      'AUDIO STUDIO': 'Audio Studio',
      'MUSIC STUDIO': 'Music Studio',
      'FILM DIRECTOR': 'Film Director',
      'AUTOMATION': 'ZERO AGENTS',
    };
    if (tools[label]) {
      await sidebar.getByRole('button', { name: 'ERSTELLEN', exact: true }).click();
      const workspace = await activeStudio('Was möchtest du erstellen?');
      await workspace.getByRole('button', { name: new RegExp('^' + tools[label]) }).click();
    } else {
      const primary = { PROJECTS: 'PROJEKTE', MEMORY: 'BIBLIOTHEK' };
      await sidebar.getByRole('button', { name: primary[label] ?? label, exact: true }).click();
    }
    studio = await activeStudio(heading);
  }

  // Model Hub: real browser navigation and client-side catalogue filtering.
  await openStudio('MODEL HUB', 'ZERO MODEL HUB');
  const modelSearch = studio.getByPlaceholder('Modelle durchsuchen (GPT-OSS, Qwen, FLUX, Sana, Whisper...)');
  await modelSearch.fill('gpt-oss');
  await modelSearch.clear();

  // Image Studio: process the bundled same-origin sample with the local canvas path.
  await openStudio('IMAGE STUDIO', 'ZERO IMAGE STUDIO');
  await studio.getByRole('button', { name: 'Noir Kontrast', exact: true }).click();
  await studio.getByText(/ZERO Local Canvas \(/).waitFor();

  // Video Studio: mount the project timeline and archived-clip UI without starting a GPU job.
  await openStudio('VIDEO STUDIO', 'ZERO VIDEO STUDIO');
  await studio.getByRole('heading', { name: 'Video-Export & Qualitätsprüfung' }).waitFor();

  // Create a second real project first so audio can be saved to a deliberately selected project.
  await openStudio('PROJECTS', 'Projekte');
  const initialProjectIds = await page.evaluate(async () => {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('Initial project list API failed');
    return (await response.json()).projects.map((project) => project.id);
  });
  assert.ok(initialProjectIds.length > 0, 'The browser fixture needs one existing project for switch testing');
  const untouchedProjectId = initialProjectIds[0];
  const audioProjectTitle = `ZERO Audio Integration ${Date.now()}`;
  await studio.getByPlaceholder('Projekttitel').fill(audioProjectTitle);
  await studio.getByPlaceholder('Kurze Logline / Beschreibung').fill('Audio persistence and playback regression fixture; no providers.');
  await studio.getByRole('button', { name: 'Projekt speichern', exact: true }).click();
  await studio.getByRole('heading', { name: audioProjectTitle, exact: true }).waitFor();
  const audioProject = await page.evaluate(async (title) => {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('Audio project list API failed');
    return (await response.json()).projects.find((project) => project.title === title) ?? null;
  }, audioProjectTitle);
  assert.ok(audioProject?.id, 'The audio target project must be persisted before saving audio');
  createdAudioProjectId = audioProject.id;

  // Audio Studio: generate a local fixture, switch project targets, and save without provider requests.
  await openStudio('AUDIO STUDIO', 'ZERO AUDIO STUDIO');
  // Other studios may remain mounted but hidden. Scope to the visible TTS form,
  // and explicitly leave AUTO before exercising the locally fulfilled Gemini fixture.
  const ttsForm = studio.locator('form').filter({ has: page.getByRole('heading', { name: 'Text-to-Speech & Voiceover', exact: true }) });
  const voiceover = ttsForm.getByPlaceholder('Deutschen oder mehrsprachigen Sprechertext eingeben...');
  const ttsModel = ttsForm.getByRole('combobox').filter({ has: page.locator('option[value="lite"]') });
  const voiceProfile = ttsForm.getByRole('combobox').filter({ has: page.locator('option[value="Charon"]') });
  await voiceover.fill('ZERO Browser-Test: lokale UI-Eingabe.');
  await ttsModel.selectOption('lite');
  assert.equal(await ttsModel.inputValue(), 'lite');
  await voiceProfile.selectOption('Charon');
  await ttsForm.getByRole('button', { name: /Gemini WAV/ }).click();
  await ttsForm.locator('audio[src^="data:audio/wav"]').waitFor();
  const projectTarget = ttsForm.getByRole('combobox').filter({ has: page.locator('option[value=""]', { hasText: 'Projekt auswählen' }) });
  await projectTarget.selectOption(createdAudioProjectId);
  assert.equal(await projectTarget.inputValue(), createdAudioProjectId, 'Audio target switch must select the requested project');
  await ttsForm.getByRole('button', { name: 'In Projekt speichern', exact: true }).click();
  const savedAudioStatus = ttsForm.getByText(`In "${audioProjectTitle}" gespeichert.`, { exact: true });
  await savedAudioStatus.waitFor();
  const savedAudioProject = await page.evaluate(async (id) => {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('Saved audio project list could not be reloaded');
    return (await response.json()).projects.find((project) => project.id === id) ?? null;
  }, createdAudioProjectId);
  assert.equal(savedAudioProject?.assets[0]?.type, 'audio', 'Saved WAV must be linked as a project audio asset');
  assert.equal(savedAudioProject.assets[0]?.modelId, 'gemini-3.8-flash-lite-tts');
  assert.equal(savedAudioProject.assets[0]?.sourceText, 'ZERO Browser-Test: lokale UI-Eingabe.', 'Audio asset must retain the complete source text');
  assert.equal(savedAudioProject.assets[0]?.voiceLabel, 'Charon', 'Audio asset must retain its voice provenance');
  assert.ok(savedAudioProject.assets[0]?.url.startsWith('data:audio/wav;base64,'), 'Persisted audio asset must retain its WAV data URL');

  // Switching away from the saved project must clear the old success state.
  await projectTarget.selectOption(untouchedProjectId);
  const retryProjectTitle = await projectTarget.locator('option:checked').innerText();
  await savedAudioStatus.waitFor({ state: 'detached' });
  const failedSaveRoute = `**/api/projects/${untouchedProjectId}/assets`;
  await page.route(failedSaveRoute, async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Simulierter lokaler Speicherfehler' }) });
  });
  await ttsForm.getByRole('button', { name: 'In Projekt speichern', exact: true }).click();
  await ttsForm.getByText('Simulierter lokaler Speicherfehler', { exact: true }).waitFor();
  await page.unroute(failedSaveRoute);
  await ttsForm.getByRole('button', { name: 'In Projekt speichern', exact: true }).click();
  await ttsForm.getByText(`In "${retryProjectTitle}" gespeichert.`, { exact: true }).waitFor();
  await ttsForm.getByText('Simulierter lokaler Speicherfehler', { exact: true }).waitFor({ state: 'detached' });
  const recoveredProject = await page.evaluate(async (id) => {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('Recovered project list could not be reloaded');
    return (await response.json()).projects.find((project) => project.id === id) ?? null;
  }, untouchedProjectId);
  assert.equal(recoveredProject?.assets[0]?.type, 'audio', 'Retry after a save failure must persist the audio asset');

  // A full browser reload must restore both project links and playable audio controls.
  await page.reload({ waitUntil: 'domcontentloaded' });
  const homeHeading = page.locator('main h1').filter({ hasText: 'BEYOND LIMITS' });
  const postReloadState = await Promise.race([
    page.getByLabel('Admin-Passwort').waitFor({ state: 'visible' }).then(() => 'login'),
    homeHeading.waitFor({ state: 'visible' }).then(() => 'authenticated'),
  ]);
  if (postReloadState === 'login') {
    await page.getByLabel('Admin-Passwort').fill(password);
    await page.getByRole('button', { name: 'Sicher anmelden' }).click();
  }
  await homeHeading.waitFor();
  await openStudio('PROJECTS', 'Projekte');
  const persistedAudioPlayers = studio.locator('audio[aria-label^="Audio abspielen: Voiceover (Charon): ZERO Browser-Test"]');
  await persistedAudioPlayers.first().waitFor();
  assert.equal(await persistedAudioPlayers.count(), 2, 'Both saved project assets must reappear as audio players after reload');
  const playbackResult = await persistedAudioPlayers.first().evaluate(async (element) => {
    const player = element;
    player.muted = true;
    player.load();
    await player.play();
    player.pause();
    return { hasSource: Boolean(player.currentSrc), error: player.error?.code ?? null };
  });
  assert.ok(playbackResult.hasSource, 'Reloaded project audio must have a playable source');
  assert.equal(playbackResult.error, null, 'Reloaded project audio must not expose a media decode error');

  // Restore the persisted voiceover back into Audio Studio without another TTS request.
  await persistedAudioPlayers.first().locator('xpath=..').getByRole('button', { name: 'Im Audio Studio öffnen' }).click();
  studio = await activeStudio('ZERO AUDIO STUDIO');
  await ttsForm.locator('audio[src^="data:audio/wav"]').waitFor();
  assert.equal(await voiceover.inputValue(), 'ZERO Browser-Test: lokale UI-Eingabe.', 'Restored audio must repopulate the complete saved voiceover text');
  assert.equal(await voiceProfile.inputValue(), 'Charon', 'Restored audio should restore its voice profile');
  assert.deepEqual(providerRequests, [], 'Restoring an audio asset must not call any provider');

  // Music Studio: render a local on-device SFX through WebAudio, not AI composition.
  await openStudio('MUSIC STUDIO', 'ZERO MUSIC STUDIO');
  await studio.getByRole('button', { name: 'Sub-Bass Impact', exact: true }).click();
  await studio.getByText('Aktiver SFX: Sub-Bass Impact').waitFor();
  await studio.locator('audio[src^="blob:"]').waitFor();

  // Studio Fusion: explicitly transfer the rendered WAV and resample it on-device.
  await studio.getByRole('button', { name: 'Für andere Studios lokal freigeben' }).click();
  await studio.getByText(/Lokal freigegeben/).waitFor();
  await openStudio('AUDIO STUDIO', 'ZERO AUDIO STUDIO');
  const localEditor = studio.getByRole('region', { name: 'Lokaler Audio-Editor' });
  const sharedAudio = localEditor.getByLabel('Freigegebene WAV');
  await sharedAudio.selectOption({ label: await sharedAudio.locator('option').filter({ hasText: 'zero-sfx-impact.wav' }).textContent() });
  await localEditor.getByRole('button', { name: 'Lokal übernehmen' }).click();
  await localEditor.getByText('Original · zero-sfx-impact.wav', { exact: true }).waitFor();
  await localEditor.getByLabel('Export-Abtastrate').selectOption('48000');
  await localEditor.getByRole('button', { name: 'WAV bearbeiten & prüfen' }).click();
  await localEditor.getByText(/WAV technisch geprüft.*48000 Hz/).waitFor();
  const wavSampleRate = await localEditor.getByLabel('Bearbeitete WAV').evaluate(async (audio) => {
    const bytes = await (await fetch(audio.src)).arrayBuffer();
    return new DataView(bytes).getUint32(24, true);
  });
  assert.equal(wavSampleRate, 48000, 'Studio Fusion exports an actual 48 kHz WAV');

  // Film Director: exercise the editor surface but never submit a generation request.
  await openStudio('FILM DIRECTOR', 'ZERO FILM DIRECTOR');
  await studio.locator('summary').filter({ hasText: 'Serien & Kontinuität' }).click();
  await studio.getByPlaceholder('Neue Serie anlegen').fill('ZERO browser smoke only');

  // Projects: create a real project through the visible UI and verify it appears.
  await openStudio('PROJECTS', 'Projekte');
  const projectTitle = `ZERO Browser E2E ${Date.now()}`;
  await studio.getByPlaceholder('Projekttitel').fill(projectTitle);
  await studio.getByPlaceholder('Kurze Logline / Beschreibung').fill('Temporary browser E2E fixture; no provider calls.');
  await studio.getByRole('button', { name: 'Projekt speichern', exact: true }).click();
  await studio.getByRole('heading', { name: projectTitle, exact: true }).waitFor();
  const projectPayload = await page.evaluate(async (title) => {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('Project list API failed during browser E2E cleanup');
    const data = await response.json();
    return data.projects.find((project) => project.title === title) ?? null;
  }, projectTitle);
  assert.ok(projectPayload?.id, 'The project created from the UI must be persisted by the API');
  createdProjectId = projectPayload.id;

  // Memory: create, search, and delete a real record through the visible UI.
  await openStudio('MEMORY', 'ZERO MEMORY');
  const memoryTitle = `ZERO Browser Memory ${Date.now()}`;
  await studio.getByPlaceholder('Titel (z.B. Kamera-Preset Berlin)').fill(memoryTitle);
  await studio.getByPlaceholder('Inhalt dauerhaft ablegen...').fill('zero-browser-e2e-local-search-fixture');
  await studio.getByPlaceholder('Schlagwörter (kommagetrennt)').fill('browser, ci');
  await studio.getByRole('button', { name: 'Im Gedächtnis sichern', exact: true }).click();
  await studio.getByRole('heading', { name: memoryTitle, exact: true }).waitFor();
  const memoryPayload = await page.evaluate(async (title) => {
    const response = await fetch('/api/memory');
    if (!response.ok) throw new Error('Memory list API failed during browser E2E cleanup');
    const data = await response.json();
    return data.memories.find((memory) => memory.title === title) ?? null;
  }, memoryTitle);
  assert.ok(memoryPayload?.id, 'The memory created from the UI must be persisted by the API');
  createdMemoryId = memoryPayload.id;
  await studio.getByPlaceholder('Erinnerungen lokal durchsuchen...').fill('zero-browser-e2e-local-search-fixture');
  await studio.getByRole('button', { name: 'Suchen', exact: true }).click();
  await studio.getByRole('heading', { name: memoryTitle, exact: true }).waitFor();
  await studio.getByRole('heading', { name: memoryTitle, exact: true }).locator('xpath=../..').getByRole('button', { name: 'Eintrag widerrufen' }).click();
  await studio.getByRole('heading', { name: memoryTitle, exact: true }).waitFor({ state: 'detached' });
  createdMemoryId = null;

  // Automation: verify the real editor and run history load; do not start a workflow.
  await openStudio('AUTOMATION', 'ZERO BRAIN & Intelligence');
  await studio.getByRole('heading', { name: 'ZERO AUTOMATION ENGINE', exact: true }).waitFor();
  await studio.getByRole('button', { name: 'Workflow planen', exact: true }).waitFor();

  assert.deepEqual(providerRequests, [], 'Browser E2E must not invoke AI providers, cloud inference, or GPU jobs');
  assert.deepEqual(pageErrors, [], 'No uncaught browser runtime errors are allowed during studio navigation');

  console.log('ZERO browser E2E passed: Model Hub, local Image Canvas, Video Studio, Audio UI, local Music SFX, Studio Fusion WAV transfer and resampling, Film Director, Projects CRUD, Memory CRUD/search, and Automation UI. External origins were blocked; no AI/provider/GPU generation requests were made.');

  // Remove temporary projects through the authenticated same-origin API.
  if (createdAudioProjectId) {
    const cleanup = await page.evaluate(async (id) => {
      const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      return { ok: response.ok, status: response.status };
    }, createdAudioProjectId);
    if (!cleanup.ok) throw new Error('Temporary audio project cleanup failed: HTTP ' + cleanup.status);
    createdAudioProjectId = null;
  }
  if (createdProjectId) {
    const cleanup = await page.evaluate(async (id) => {
      const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      return { ok: response.ok, status: response.status };
    }, createdProjectId);
    if (!cleanup.ok) throw new Error('Temporary browser E2E project cleanup failed: HTTP ' + cleanup.status);
    createdProjectId = null;
  }
  await context.close();
} finally {
  // Best-effort cleanup keeps CI fixtures isolated even if an assertion fails.
  try {
    if (createdMemoryId) {
      await pageCleanup(baseUrl, password, '/api/memory/' + encodeURIComponent(createdMemoryId));
    }
  } catch {}
  try {
    if (createdProjectId) {
      await pageCleanup(baseUrl, password, '/api/projects/' + encodeURIComponent(createdProjectId));
    }
  } catch {}
  try {
    if (createdAudioProjectId) {
      await pageCleanup(baseUrl, password, '/api/projects/' + encodeURIComponent(createdAudioProjectId));
    }
  } catch {}
  await browser.close();
}

async function pageCleanup(base, adminPassword, path) {
  const response = await fetch(new URL('/api/auth/login', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: adminPassword }),
  });
  if (!response.ok) throw new Error('Cleanup login failed');
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  const deletion = await fetch(new URL(path, base), { method: 'DELETE', headers: { cookie } });
  if (!deletion.ok && deletion.status !== 404) throw new Error('Cleanup failed: HTTP ' + deletion.status);
}
