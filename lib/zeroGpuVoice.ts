import { assertDurableRoleTake, type DirectorRoleScope } from './directorRoleScope.ts';
import { sameSceneVoice } from '../src/zero/compiler/persistedSceneContract.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from './sceneSpeech.ts';
import { QWEN_ROLE_MAX_CHARS, hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
import { readProviderMedia } from '../src/zero/core/providerStream.ts';
import { createRoleJobJournal, validRoleEvent, validRoleResultPath } from '../src/zero/memory/roleJobJournal.ts';
import { withDirectorClipJobLock } from './directorClipJobs.ts';
import { providerStreamFailure, ZeroGpuProductionPausedError } from './zeroGpuDiagnostics.ts';
import { QWEN_ROLE_MODEL, isQwenRoleTake, linkedRoleTakeMatches, matchesQwenRoleTake, findUniqueQwenRoleTake, qwenVoiceForRole, resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { assertZeroGpuPcmWav } from './zeroGpuContracts.ts';
import { checkPublicZeroGpuContract, checkServerZeroGpuQuota, readZeroGpuJson, verifyZeroGpuContract, zeroGpuRequest, zeroGpuServerFetcher } from './zeroGpuReadiness.ts';
import { readZeroGpuResult } from './zeroGpuResult.ts';
import { NARRATOR_DIRECTIONS, type NarratorDirection } from './narratorDirection.ts';
import { readQwenRoleVoicePlan } from '../src/zero/memory/directorCastVoices.ts';

const contract = {
  space: 'Qwen/Qwen3-TTS', origin: 'https://qwen-qwen3-tts.hf.space',
  endpoint: '/generate_custom_voice', parameters: ['text', 'language', 'speaker', 'instruct', 'model_size'],
} as const;
const MAX_WAV_BYTES = 2 * 1024 * 1024;
const provider = 'Qwen3-TTS (Sprache)' as const;

export function checkQwenAvailability(signal?: AbortSignal, fetcher: typeof fetch = zeroGpuServerFetcher('qwen3tts', fetch)): Promise<void> {
  return checkPublicZeroGpuContract(contract, provider, false, signal, fetcher);
}
export type QwenGermanVoice = 'Vivian' | 'Ryan';

type RoleJournal = Awaited<ReturnType<typeof createRoleJobJournal>>;

export async function generateQwenGermanTake(text: string, voice: QwenGermanVoice, signal?: AbortSignal, fetcher: typeof fetch = fetch, journal?: RoleJournal, performance?: NarratorDirection, directorRole?: DirectorRoleScope): Promise<Blob> {
  const spoken = text.trim();
  if (!spoken || spoken.length > QWEN_ROLE_MAX_CHARS || !['Vivian', 'Ryan'].includes(voice) ||
      (performance !== undefined && !Object.hasOwn(NARRATOR_DIRECTIONS, performance))) {
    throw new Error('Die Qwen-Rollenaufnahme benötigt eine gültige Stimme, Regie und höchstens 420 Zeichen.');
  }
  const deadline = AbortSignal.timeout(105_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const pending = journal?.read();
  // Legacy locally accepted jobs remain GET-only; all new Director jobs are scoped.
  const scoped = directorRole && (!pending || pending.durable) ? directorRole : undefined;
  if(pending?.durable&&!scoped)throw new Error('Dauerhafter Qwen-Auftrag benötigt Projektidentität.');
  if(scoped&&!journal)throw new Error('Rollenjournal fehlt.');
  const request = zeroGpuRequest(active, zeroGpuServerFetcher('qwen3tts', fetcher, undefined, scoped), provider);
  const endpoint = contract.origin + '/gradio_api/call' + contract.endpoint;
  if (pending?.archived) throw new Error('Rollenaufnahme bereits archiviert. Episode neu öffnen.');
  if (pending && !pending.eventId) throw new Error('Vorheriger Sprachauftrag unbestätigt. Kein neuer Auftrag gestartet.');
  let eventId = pending?.eventId;
  if (!eventId) {
    await verifyZeroGpuContract(contract, request, false, provider, active);
    await checkServerZeroGpuQuota('qwen3tts', provider, active, fetcher);
    active.throwIfAborted();
    journal?.begin(Boolean(scoped));
    let submitted: { event_id?: unknown };
    try {
      submitted = await readZeroGpuJson(await request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: [spoken, 'German', voice, performance ? NARRATOR_DIRECTIONS[performance].style : '', '0.6B'] }),
      }), active, provider, 128 * 1024) as { event_id?: unknown };
    } catch (error) {
      if (error instanceof ZeroGpuProductionPausedError && error.submissionRejected) journal?.clear();
      throw error;
    }
    if (!validRoleEvent(submitted?.event_id)) throw new Error('Qwen hat den Sprachauftrag nicht bestätigt.');
    eventId = submitted.event_id;
    journal?.accepted(eventId);
  }
  let url: URL;
  if (pending?.resultPath) {
    // The provider stream may be one-shot; resume from the verified file path.
    url = new URL(pending.resultPath, contract.origin);
  } else {
    let result: unknown;
    try {
      result = await readZeroGpuResult(await request(endpoint + '/' + eventId), active, provider);
    } catch (error) {
      if (error instanceof ZeroGpuProductionPausedError && error.reason !== 'unknown') journal?.clear();
      throw error;
    }
    // Qwen can return an application failure in a completed Gradio event.
    // Release only classified terminal quota/busy outcomes, never unknown jobs.
    if (Array.isArray(result) && result.length === 2 && result[0] === null &&
        typeof result[1] === 'string' && /^Error:\s/u.test(result[1])) {
      const failure = providerStreamFailure(result[1], provider);
      if (failure.reason !== 'unknown') journal?.clear();
      throw failure;
    }
    const file = Array.isArray(result) ? result[0] : null;
    if (typeof file?.url !== 'string') throw new Error('Qwen hat keine Sprachaufnahme geliefert.');
    url = new URL(file.url, contract.origin);
    if (url.origin !== contract.origin || url.username || url.password || !validRoleResultPath(url.pathname)) {
      throw new Error('Qwen hat eine unerwartete Audioquelle geliefert.');
    }
    // Never persist signed query parameters. For such URLs retain the event ID.
    if (!url.search && !url.hash) journal?.result(url.pathname);
  }
  active.throwIfAborted();
  const response = await request(url.href);
  const blob = await readProviderMedia(response, active, {
    maxBytes: MAX_WAV_BYTES, mimeType: 'audio/wav', missingMessage: 'Qwen hat keine Audiodaten geliefert.',
    oversizeMessage: 'Die Rollenaufnahme überschreitet 2 MiB.',
  });
  await assertZeroGpuPcmWav(blob, 45, 'Qwen hat keine vollständige hörbare PCM-WAV-Datei geliefert.', true);
  await journal?.confirmBytes(blob,active);
  active.throwIfAborted();
  return blob;
}

export { QWEN_ROLE_MODEL };

/** Stable role identifier, not a mutable display name. */
export function qwenRoleLabel(speakerId: string, voice: QwenGermanVoice, performance?: NarratorDirection): string {
  const label = `Qwen:${voice}:${speakerId}${performance ? `:${performance}` : ''}`;
  if (!['Vivian', 'Ryan'].includes(voice) || !/^[\w-]{1,100}$/.test(speakerId) || label.length > 100 ||
      (performance !== undefined && !Object.hasOwn(NARRATOR_DIRECTIONS, performance))) throw new Error('Ungültige Qwen-Rollen-ID.');
  return label;
}

type RoleProject = Pick<import('../src/types/zero.ts').StudioProject, 'id' | 'version' | 'scenes' | 'assets' | 'directorInput'>;
type RoleAsset = import('../src/types/zero.ts').ProjectAsset;
type SpeechTurn = import('../src/types/zero.ts').FilmSpeechTurn;

/** Prepare each missing character take once. Persist every successful take before requesting the next.
 * A resumed run can recover exact takes even if the previous run stopped before saving scene bindings.
 */
export async function prepareQwenCast<P extends RoleProject>(
  project: P,
  chooseVoice: (speakerId: string) => QwenGermanVoice,
  io: {
    synthesize: (turn: SpeechTurn, voice: QwenGermanVoice, signal?: AbortSignal, journal?: RoleJournal) => Promise<string>;
    save: (asset: Pick<RoleAsset, 'type' | 'title' | 'url' | 'modelId' | 'sourceText' | 'voiceLabel'>, signal?: AbortSignal, journal?: RoleJournal) => Promise<{ asset: RoleAsset; project: P }>;
    restoreJournal?: (journal:RoleJournal, turn:SpeechTurn, voice:QwenGermanVoice, signal?:AbortSignal)=>Promise<void>;
    performanceForTurn?: (scene: RoleProject['scenes'][number], turn: SpeechTurn) => NarratorDirection | undefined;
    /** Resume only: keep an audible, exact already mixed scene without new role jobs. */
    validateCompletedMix?: (scene: RoleProject['scenes'][number], signal?: AbortSignal) => Promise<boolean>;
    /** Review all reused role takes before any new synthesis, not merely their identity. */
    validateArchivedTake?: (url: string, signal?: AbortSignal) => Promise<boolean>;
  },
  signal?: AbortSignal,
  maxNewTakes = 12,
  includeNarrator = false,
  journaled = false,
): Promise<P> {
  if (!Number.isInteger(maxNewTakes) || maxNewTakes < 0 || maxNewTakes > 200) throw new Error('Ungültiges Rollenlimit.');
  const plannedVoices = readQwenRoleVoicePlan(project.directorInput?.qwenRoleVoices);
  const signature = (p: RoleProject) => JSON.stringify([p.directorInput?.qwenRoleVoices ?? null, p.scenes.map(s => [s.id, s.speechTurns, s.narrationText, s.dialogueText])]);
  const original = signature(project);
  const performanceForTurn = io.performanceForTurn;
  function applyInferredPerformance(scene: RoleProject['scenes'][number], turn: SpeechTurn): SpeechTurn {
    const performance = turn.performance ?? performanceForTurn?.(scene, turn);
    if (performance && !Object.hasOwn(NARRATOR_DIRECTIONS, performance)) throw new Error('Ungültige emotionale Sprachregie.');
    return performance && !turn.performance ? { ...turn, performance } : turn;
  }
  let latest = project;
  let count = 0;
  // Validate the persisted signature before deriving new performance cues.
  // A saved mix may predate automatic directions or individual take archives.
  for(const scene of project.scenes)for(const [turnIndex,turn] of (scene.speechTurns??[]).entries()){
    const take=resolveLinkedRoleTake(project.assets,turn);
    if(take)await assertDurableRoleTake(take,turn,{projectId:project.id,sceneId:scene.id,turnIndex},signal);
  }
  const retainedMixes = new Map<string, RoleProject['scenes'][number]>();
  if(io.validateCompletedMix)for(const scene of project.scenes){
    signal?.throwIfAborted();
    const turns=scene.speechTurns,voice=scene.voiceover;
    if(!turns?.length||!hasAudioDataUrl(scene.audioDataUrl)||voice?.modelId!==CAST_VOICE_MODEL||
      voice.castSignature!==castSpeechSignature(turns)||voice.sourceText!==sceneSpeechText(scene))continue;
    if(await io.validateCompletedMix(scene,signal))retainedMixes.set(scene.id,scene);
    signal?.throwIfAborted();
  }
  function assertRetainedMixes(p: RoleProject){
    for(const [id,scene] of retainedMixes){
      const confirmed=p.scenes.find(item=>item.id===id);
      if(!confirmed||!sameSceneVoice(scene,confirmed))throw new Error('Bestätigter Rollenmix wurde zwischenzeitlich verändert. Episode neu öffnen.');
    }
  }
  const selectedVoices = new Map<string, QwenGermanVoice>();
  function resolveVoice(assets: readonly RoleAsset[], speakerId: string): QwenGermanVoice {
    const voices = [...new Set(assets.flatMap(asset => asset.type === 'audio' && asset.modelId === QWEN_ROLE_MODEL
      ? [qwenVoiceForRole(asset, speakerId)].filter((voice): voice is QwenGermanVoice => Boolean(voice)) : []))];
    const pinned = plannedVoices?.get(speakerId);
    if (plannedVoices && !pinned) throw new Error(`Gespeicherte Qwen-Stimme für ${speakerId} fehlt. Keine automatische Neuerzeugung.`);
    const selected = selectedVoices.get(speakerId) ?? pinned;
    if (voices.length > 1 || (selected && voices[0] && selected !== voices[0])) throw new Error(`Mehrdeutige Qwen-Stimme für ${speakerId}. Bitte eine Stimme zuordnen.`);
    const voice = selected ?? voices[0] ?? chooseVoice(speakerId);
    qwenRoleLabel(speakerId, voice);
    selectedVoices.set(speakerId, voice);
    return voice;
  }
  const journals = new Map<string, RoleJournal>();
  const recover = new Map<string, { turn: SpeechTurn; voice: QwenGermanVoice; journal: RoleJournal }>();
  const jobKey = (turn: SpeechTurn, voice: QwenGermanVoice) => JSON.stringify([turn.speakerId, turn.text, voice, turn.performance ?? '']);
  async function journalFor(turn: SpeechTurn, voice: QwenGermanVoice) {
    if (!journaled) return undefined;
    const key = jobKey(turn, voice);
    let journal = journals.get(key);
    if (!journal) {
      journal = await createRoleJobJournal(project.id, turn.speakerId, turn.text, voice, undefined, undefined, turn.performance);
      signal?.throwIfAborted();
      await io.restoreJournal?.(journal,turn,voice,signal);
      signal?.throwIfAborted();
      journals.set(key, journal);
    }
    return journal;
  }
  function pendingJob(journal?: RoleJournal) {
    const pending = journal?.read();
    if (pending?.archived) throw new Error('Rollenaufnahme bereits archiviert. Episode neu öffnen.');
    if (pending && !pending.eventId) throw new Error('Vorheriger Sprachauftrag unbestätigt. Kein neuer Auftrag gestartet.');
    return pending;
  }
  function linkedTake(assets: readonly RoleAsset[], turn: SpeechTurn) {
    const resolved = resolveLinkedRoleTake(assets, turn);
    if (!resolved && assets.some(asset => linkedRoleTakeMatches(asset, turn))) {
      throw new Error(`Widersprüchliche Archivdaten für ${turn.speakerId}. Keine automatische Rollenaufnahme gewählt.`);
    }
    const pinned = plannedVoices?.get(turn.speakerId);
    if (resolved && pinned && assets.some(asset => asset.url === resolved.url && isQwenRoleTake(asset) && !matchesQwenRoleTake(asset, turn, pinned))) {
      throw new Error(`Archivierte Qwen-Rollenaufnahme widerspricht dem gespeicherten Stimmenplan für ${turn.speakerId}.`);
    }
    return resolved;
  }
  function requireExplicitRoleLink(turn: SpeechTurn, archived: RoleAsset | undefined) {
    // An invalid explicit assignment is not an empty slot. It may be repaired
    // from an exact, already existing role take, never by starting a new job.
    if (turn.audioAssetId && !archived) {
      throw new Error(`Rollenaufnahme für ${turn.speakerId} fehlt oder passt nicht. Bitte eine passende Aufnahme zuordnen oder die Rolle ausdrücklich neu aufnehmen.`);
    }
  }
  function requireDurableTakeReceipt(take: RoleAsset, journal?: RoleJournal) {
    const proof = journal?.read();
    if (!proof?.durable) return;
    const receipt = take.studioDelivery;
    if (!proof.providerBytes || !receipt || receipt.projectId !== project.id || receipt.manualScope !== undefined ||
      receipt.sha256 !== proof.providerBytes.sha256 || typeof receipt.runId !== 'string' || !receipt.runId.startsWith('role-') ||
      (proof.assetId !== undefined && proof.assetId !== take.id)) {
      throw new Error('Dauerhafter Qwen-Rollen-Nachweis fehlt oder widerspricht dem Auftrag.');
    }
  }
  const validatedInlineTakes = new Set<string>();
  async function reviewArchivedTake(take: RoleAsset,turn:SpeechTurn): Promise<void> {
    signal?.throwIfAborted();
    // Existing archives remain usable without browser storage. If an actual
    // byte receipt is available, a mismatching take must not authorize reuse.
    let available=false;try{available=Boolean(globalThis.localStorage);}catch{/* legacy archive reuse without storage */}
    const voice=isQwenRoleTake(take)?qwenVoiceForRole(take,turn.speakerId):undefined;
    // Check an unlinked, automatically selected receipt as well as explicit
    // links. Manual receipts were already checked with their exact slot above.
    if(take.studioDelivery?.manualScope===undefined)await assertDurableRoleTake(take,turn,undefined,signal);
    if(journaled&&available&&voice&&take.studioDelivery?.manualScope===undefined&&(!(typeof take.studioDelivery?.runId==='string'&&take.studioDelivery.runId.startsWith('role-'))||take.studioDelivery.projectId===project.id)){const journal=await journalFor(turn,voice);requireDurableTakeReceipt(take,journal);await journal?.verifyDataUrl(take.url,signal);}

    if (!io.validateArchivedTake) return;
    const inline = hasAudioDataUrl(take.url);
    if (inline && validatedInlineTakes.has(take.url)) return;
    const usable = await io.validateArchivedTake(take.url, signal);
    signal?.throwIfAborted();
    if (!usable) throw new Error('Archivierte Rollenaufnahme ist stumm oder beschädigt. Keine automatische Neuerzeugung.');
    if (inline) validatedInlineTakes.add(take.url);
  }
  async function produceTake(turn: SpeechTurn, voice: QwenGermanVoice, journal?: RoleJournal, recoveryOnly = false) {
    const voiceLabel = qwenRoleLabel(turn.speakerId, voice, turn.performance);
    const generateAndSave = async () => {
      signal?.throwIfAborted();
      const existing = findUniqueQwenRoleTake(latest.assets, turn, voice);
      if (existing) { await reviewArchivedTake(existing,turn); return existing; }
      requireExplicitRoleLink(turn, existing);
      const pending = pendingJob(journal);
      // A recovery pass must never turn a disappeared reservation into a POST.
      if (recoveryOnly && !pending?.eventId) throw new Error('Sprachauftrag hat sich geändert. Episode neu öffnen.');
      if (!pending && count >= maxNewTakes) throw new Error('Rollenaufnahmen gespeichert. Kostenloses Produktionskontingent dieses Durchlaufs erreicht; Episode fortsetzen.');
      if (latest.assets.length >= 200) throw new Error('Projekt-Assetlimit erreicht.');
      if (!pending) count++;
      const url = await io.synthesize(turn, voice, signal, journal);
      signal?.throwIfAborted();
      if (!hasAudioDataUrl(url) || !url.startsWith('data:audio/wav;base64,') || url.length > 3 * 1024 * 1024) throw new Error('Ungültige Qwen-Sprachaufnahme.');
      await journal?.verifyDataUrl(url,signal);
      const saved = await io.save({ type: 'audio', title: `Qwen ${voice} · ${turn.text.slice(0, 60)}`, url,
        modelId: QWEN_ROLE_MODEL, sourceText: turn.text, voiceLabel }, signal,journal);
      signal?.throwIfAborted();
      if (saved.project.id !== project.id || signature(saved.project) !== original) throw new Error('Drehbuch wurde zwischenzeitlich geändert. Episode neu öffnen.');
      assertRetainedMixes(saved.project);
      const confirmed = resolveLinkedRoleTake(saved.project.assets, { ...turn, audioAssetId: saved.asset.id });
      if (!confirmed || !matchesQwenRoleTake(confirmed, turn, voice) || confirmed.url !== url) throw new Error('Rollenaufnahme wurde nicht im Projekt bestätigt.');
      requireDurableTakeReceipt(confirmed,journal);
      await assertDurableRoleTake(confirmed, turn, undefined, signal);
      signal?.throwIfAborted();
      latest = saved.project;
      journal?.archived(journal.read()?.providerBytes?confirmed.id:undefined);
      return confirmed;
    };
    return journal ? await withDirectorClipJobLock(journal.key, generateAndSave, signal) : await generateAndSave();
  }
  // Resolve known conflicts and all missing-role reservations before spending quota.
  const plannedTurns = new Map<string, SpeechTurn[]>();
  for (const scene of project.scenes) {
    // No missing work in an already confirmed mix; its journals are untouched.
    if (retainedMixes.has(scene.id) || !scene.speechTurns?.length) continue;
    const turns: SpeechTurn[] = [];
    for (const savedTurn of scene.speechTurns) {
      signal?.throwIfAborted();
      if (savedTurn.speakerId === 'narrator' && !includeNarrator && !savedTurn.audioAssetId) {
        turns.push(applyInferredPerformance(scene, savedTurn));
        continue;
      }
      let turn = savedTurn;
      let archived = linkedTake(project.assets, turn);
      if (archived) {
        await reviewArchivedTake(archived,turn);
        turns.push(turn);
        continue;
      }
      const voice = resolveVoice(project.assets, turn.speakerId);
      archived = findUniqueQwenRoleTake(project.assets, turn, voice);
      let journal: RoleJournal | undefined;
      if (!archived) {
        const directed = applyInferredPerformance(scene, turn);
        if (directed !== turn) {
          archived = linkedTake(project.assets, directed) ?? findUniqueQwenRoleTake(project.assets, directed, voice);
          if (archived) {
            turn = directed;
          } else {
            // An undirected reservation uses a different key from the inferred one.
            // Check it before scheduling a differently directed request for the same line.
            const previousJournal = await journalFor(turn, voice);
            if (pendingJob(previousJournal)) journal = previousJournal;
            else turn = directed;
          }
        }
      }
      turns.push(turn);
      if (archived) { await reviewArchivedTake(archived,turn); continue; }
      requireExplicitRoleLink(savedTurn, archived);
      if (!turn.text.trim() || turn.text.length > QWEN_ROLE_MAX_CHARS) {
        throw new Error('Die Qwen-Rollenaufnahme benötigt eine gültige Stimme und höchstens 420 Zeichen.');
      }
      // Validate the full directed label before recovering or dispatching any
      // earlier line; the persisted label and the server use the same limit.
      qwenRoleLabel(turn.speakerId, voice, turn.performance);
      journal ??= await journalFor(turn, voice);
      if (journal && pendingJob(journal)?.eventId) recover.set(jobKey(turn, voice), { turn, voice, journal });
    }
    plannedTurns.set(scene.id, turns);
  }
  // Recover already accepted jobs first, even if an earlier scene needs a new take.
  // Bind the original scene/turn order only after this recovery pass.
  for (const { turn, voice, journal } of recover.values()) {
    signal?.throwIfAborted();
    resolveVoice(latest.assets, turn.speakerId);
    await produceTake(turn, voice, journal, true);
  }
  const bindings = new Map<string, SpeechTurn[]>();
  for (const [sceneId, planned] of plannedTurns) {
    const turns: SpeechTurn[] = [];
    for (const turn of planned) {
      signal?.throwIfAborted();
      if (turn.speakerId === 'narrator' && !includeNarrator && !turn.audioAssetId) { turns.push(turn); continue; }
      const linked=linkedTake(latest.assets, turn);
      if (linked) { await reviewArchivedTake(linked,turn); turns.push(turn); continue; }
      const voice = resolveVoice(latest.assets, turn.speakerId);
      const archived=findUniqueQwenRoleTake(latest.assets, turn, voice);
      requireExplicitRoleLink(turn, archived);
      if (archived) await reviewArchivedTake(archived,turn);
      const take = archived ?? await produceTake(turn, voice, await journalFor(turn, voice));
      turns.push({ ...turn, audioAssetId: take.id });
    }
    bindings.set(sceneId, turns);
  }
  signal?.throwIfAborted();
  assertRetainedMixes(latest);
  const scenes = latest.scenes.map(scene => {
    const speechTurns = bindings.get(scene.id);
    return speechTurns && JSON.stringify(speechTurns) !== JSON.stringify(scene.speechTurns)
      ? { ...scene, speechTurns, audioDataUrl: undefined, voiceover: undefined } : scene;
  });
  return { ...latest, scenes };
}
