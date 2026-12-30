import type { StudioProject, ProjectAsset, FilmSpeechTurn } from '../src/types/zero.ts';
import { LOCAL_ROLE_MODEL, localRoleLabel, matchesLocalRoleTake, readLocalCast, type LocalVoice, type LocalRoleVoice } from '../src/zero/memory/localCast.ts';
import { piperTakeFromUrl } from '../src/zero/studio/piperTake.mjs';
import { resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { productionProjectIdentity, samePreparedScene } from '../src/zero/compiler/persistedSceneContract.ts';
import { castAudioDigest } from './castTimeline.mjs';
import { sceneSpeechText, spokenGermanText } from './sceneSpeech.ts';

type LocalTake = Pick<ProjectAsset,'type'|'url'|'modelId'|'title'|'voiceLabel'|'sourceText'> & { expectedVersion: number };
type LocalCastServices = {
  synthesize: (text: string, voice: LocalVoice, turn: FilmSpeechTurn, signal?: AbortSignal) => Promise<string>;
  validate: (url: string, signal?: AbortSignal) => Promise<boolean>;
  save: (take: LocalTake, signal?: AbortSignal) => Promise<{asset: ProjectAsset; project: StudioProject}>;
  recordPiper?: (sceneId:string,turnIndex:number,expectedVersion:number,signal?:AbortSignal) => Promise<{asset:ProjectAsset;project:StudioProject}>;
};

/** Resolve and validate the entire saved cast before opening a local worker.
 * A completed upload is recoverable even if the final scene link was interrupted. */
export async function prepareLocalCast(project: StudioProject, io: LocalCastServices, signal?: AbortSignal): Promise<StudioProject> {
  const input = project.directorInput;
  if (!project.ownerId || project.directorMode !== 'storyboard' || project.directorVoice !== 'local' ||
      project.directorLocalRoleFallback || !input?.offlineOnly || !input.roleDialogue || input.generateImages ||
      input.sendAudioReferences || input.sendClipReferences || input.allowOwnServerCpuMp4) throw Error('Lokaler Rollenvertrag ist nicht bestätigt.');
  const cast = new Map(readLocalCast(input.localCast).map(item => [item.speakerId, item.voice]));
  const brief = productionProjectIdentity(project);
  const known = new Map<string, ProjectAsset>();
  const missing = new Map<string, { turn: FilmSpeechTurn; voice: LocalRoleVoice; sceneId:string; turnIndex:number }>();
  const verified = new Set<string>();
  const keyOf = (turn: FilmSpeechTurn, voice: LocalRoleVoice) => JSON.stringify([localRoleLabel(turn, voice), turn.text]);
  const checkTake = async (take: ProjectAsset, turn: FilmSpeechTurn, voice: LocalRoleVoice) => {
    if (!matchesLocalRoleTake(take, turn, voice)) throw Error('Archivaufnahme passt nicht zur lokalen Rolle.');
    if (verified.has(take.url)) return;
    if (await castAudioDigest(take.url) !== take.audioDigest) throw Error('Prüfsumme der archivierten Rollenaufnahme stimmt nicht.');
    if (voice==='thorsten' && !piperTakeFromUrl(take.url)) throw Error('Die Lautzeiten der Aufnahme fehlen oder sind beschädigt.');
    signal?.throwIfAborted();
    if (!await io.validate(take.url, signal)) throw Error('Archivierte Rollenaufnahme ist stumm oder beschädigt.');
    signal?.throwIfAborted();
    verified.add(take.url);
  };
  signal?.throwIfAborted();
  for (const scene of project.scenes) {
    if (sceneSpeechText(scene) && !scene.speechTurns?.length) throw Error('Sprecherzuordnung fehlt. Keine Ein-Stimmen-Ersetzung.');
    for (const [turnIndex,turn] of (scene.speechTurns ?? []).entries()) {
      const voice = cast.get(turn.speakerId);
      if (!voice || turn.geminiVoice) throw Error('Unbekannte oder fremde Rollenstimme.');
      const key = keyOf(turn, voice);
      const candidates = project.assets.filter(asset => asset.voiceLabel === localRoleLabel(turn, voice) && asset.sourceText === turn.text);
      if (new Set(candidates.map(a => a.url)).size > 1) throw Error('Mehrdeutige lokale Rollenaufnahme.');
      const audioAssetId = turn.audioAssetId ?? candidates[0]?.id;
      if (!audioAssetId) {
        if (!missing.has(key)) missing.set(key, { turn, voice, sceneId:scene.id, turnIndex });
        continue;
      }
      const take = resolveLinkedRoleTake(project.assets, { ...turn, audioAssetId });
      if (!take) throw Error('Lokale Rollenaufnahme fehlt oder hat widersprüchliche Archivdaten.');
      await checkTake(take, turn, voice);
      known.set(key, take);
    }
  }
  if (project.assets.length + missing.size > 200) throw Error('Für die fehlenden Rollenaufnahmen reicht das Projekt-Assetlimit nicht aus.');
  if (!io.recordPiper && [...missing.values()].some(t=>t.voice==='thorsten')) throw Error('Die bestätigte Thorsten-Stimme fehlt. Keine Ersatzstimme verwendet.');
  let latest = project;
  for (const [key, {turn,voice,sceneId,turnIndex}] of missing) {
    signal?.throwIfAborted();
    if (known.has(key)) continue;
    let url:string, saved:Awaited<ReturnType<LocalCastServices['save']>>;
    if (voice==='thorsten') {
      saved=await io.recordPiper!(sceneId,turnIndex,project.version,signal);
      url=saved.asset.url;
    } else {
      url = await io.synthesize(spokenGermanText(turn.text), voice, turn, signal);
      signal?.throwIfAborted();
      if (!url.startsWith('data:audio/wav;base64,') || url.length > 3 * 1024 * 1024 ||
          !await io.validate(url,signal)) throw Error('Ungültige lokale Rollenaufnahme.');
      signal?.throwIfAborted();
      saved = await io.save({type:'audio', title:'eSpeak ' + voice + ' · ' + turn.text.slice(0,60),
        modelId: LOCAL_ROLE_MODEL, url, voiceLabel: localRoleLabel(turn, voice), sourceText: turn.text,
        expectedVersion: project.version}, signal);
    }
    signal?.throwIfAborted();
    latest = saved.project;
    if (latest.id !== project.id || latest.ownerId !== project.ownerId || latest.version !== project.version ||
        productionProjectIdentity(latest) !== brief || latest.scenes.length !== project.scenes.length ||
        !project.scenes.every((scene,i) => samePreparedScene(scene,latest.scenes[i]))) {
      throw Error('Projekt oder Rollenplan wurde während der Aufnahme geändert. Episode neu öffnen.');
    }
    const take = resolveLinkedRoleTake(latest.assets, { ...turn, audioAssetId: saved.asset.id });
    if (!take || take.url !== url || saved.asset.url !== url) throw Error('Lokale Rollenaufnahme nicht bestätigt.');
    await checkTake(take,turn,voice);
    known.set(key,take);
  }
  signal?.throwIfAborted();
  const scenes = latest.scenes.map(scene => !scene.speechTurns?.length ? scene : {
    ...scene, speechTurns: scene.speechTurns.map(turn => {
      const voice = cast.get(turn.speakerId)!;
      const take = known.get(keyOf(turn, voice));
      const link = { ...turn, audioAssetId: turn.audioAssetId ?? take?.id };
      const stored = resolveLinkedRoleTake(latest.assets, link);
      if (!stored || stored.url !== take?.url || stored.audioDigest !== take.audioDigest ||
          !matchesLocalRoleTake(stored, turn, voice)) throw Error('Rollenarchiv wurde zwischenzeitlich geändert.');
      return link;
    }),
  });
  return { ...latest, scenes };
}
