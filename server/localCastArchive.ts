import { createHash } from 'node:crypto';
import type { FilmScene, FilmSpeechTurn, ProjectAsset, StudioProject } from '../src/types/zero.ts';
import { isLocalRoleTake, matchesLocalRoleTake, readLocalCast, localRoleLabel, type LocalRoleVoice } from '../src/zero/memory/localCast.ts';
import { PIPER_ROLE_MODEL, readPiperTake } from '../src/zero/studio/piperTake.mjs';
import { resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { parseBase64DataUrl } from './mediaUtils.ts';
import { isNarrationWav } from '../lib/localNarration.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
import { readCastTimeline } from '../lib/castTimeline.mjs';

const digest = (url: string) => createHash('sha256').update(url).digest('hex');
function validWorkerWav(url: string, modelId?:string) {
  try {
    const audio = parseBase64DataUrl(url, ['audio/wav'], 2 * 1024 * 1024);
    if (!audio) return false;
    const bytes = Buffer.from(audio.data, 'base64');
    if (modelId===PIPER_ROLE_MODEL) {
      return Boolean(readPiperTake(bytes)) && isNarrationWav(new Uint8Array(bytes).buffer);
    }
    // The pinned eSpeak worker emits canonical 16-bit mono PCM. A disguised,
    // oversized or ambiguous multi-data-chunk WAV is not a worker recording.
    return bytes.length >= 46 && bytes.toString('ascii', 12, 16) === 'fmt ' && bytes.readUInt32LE(16) === 16 &&
      bytes.readUInt16LE(22) === 1 && bytes.readUInt32LE(24) === 22050 &&
      bytes.toString('ascii', 36, 40) === 'data' && bytes.readUInt32LE(40) === bytes.length - 44 &&
      isNarrationWav(new Uint8Array(bytes).buffer);
  } catch { return false; }
}

type Admission = { status: 200; asset: ProjectAsset; existing: boolean } | { status: 400 | 409; error: string };
export function admitLocalRecording(project: StudioProject, upload: ProjectAsset, expectedVersion: unknown): Admission {
  const input = project.directorInput;
  if (project.version !== expectedVersion || project.directorVoice !== 'local' ||
      project.directorMode !== 'storyboard' || !input?.localCast || project.directorLocalRoleFallback ||
      !input.roleDialogue || !input.offlineOnly || input.generateImages || input.sendAudioReferences ||
      input.sendClipReferences || input.allowOwnServerCpuMp4) {
    return { status: 409, error: 'Lokaler Rollenplan oder Projektversion stimmt nicht überein.' };
  }
  if (!validWorkerWav(upload.url,upload.modelId)) return { status: 400, error: 'Lokale Rollenaufnahme benötigt eine gültige Sprach-WAV.' };
  const asset = { ...upload, audioDigest: digest(upload.url) };
  const voices = new Map(readLocalCast(input.localCast).map(item => [item.speakerId, item.voice]));
  const relevant = project.scenes.flatMap(s => s.speechTurns ?? []).filter(turn =>
    voices.has(turn.speakerId) && matchesLocalRoleTake(asset,turn,voices.get(turn.speakerId)));
  if (!relevant.length) return { status: 400, error: 'Aufnahme passt nicht zum lokalen Drehbuch.' };
  const aliases = project.assets.filter(item => item.url === asset.url ||
    (item.sourceText === asset.sourceText && item.voiceLabel === asset.voiceLabel));
  if (aliases.some(item => item.url !== asset.url || item.audioDigest !== asset.audioDigest ||
      !matchesLocalRoleTake(item,relevant[0],voices.get(relevant[0].speakerId))) ||
      relevant.some(turn => turn.audioAssetId && resolveLinkedRoleTake(project.assets,turn)?.url !== asset.url)) {
    return { status: 409, error: 'Abweichende Rollenaufnahme bleibt erhalten.' };
  }
  if (!aliases.length && project.status === 'Exportiert') return { status: 409, error: 'Die Episode ist bereits exportiert.' };
  return { status: 200, existing: aliases.length > 0, asset: aliases[0] ?? asset };
}

/** A matching archive entry must be intact. Never skip a corrupt match to
 * silently regenerate, or choose between distinct takes in different episodes. */
export function findSeriesRecording(history: readonly StudioProject[], turn: FilmSpeechTurn, voice: LocalRoleVoice) {
  const label = localRoleLabel(turn,voice);
  let selected: ProjectAsset | undefined;
  for (const past of history) {
    for (const asset of past.assets ?? []) {
      if (asset.voiceLabel !== label || asset.sourceText !== turn.text) continue;
      const linked = resolveLinkedRoleTake(past.assets, {...turn, audioAssetId: asset.id});
      if (!linked || !matchesLocalRoleTake(linked, turn, voice) ||
          linked.audioDigest !== digest(linked.url) || !validWorkerWav(linked.url,linked.modelId) ||
          (selected && linked.url !== selected.url)) throw Error('Widersprüchliche lokale Rollenaufnahme im Serienarchiv.');
      selected ??= linked;
    }
  }
  return selected;
}

/** Preserve the fixed role contract even on ordinary project saves and
 * checkpoints. A link may be absent until the first completed recording. */
export function validateLocalCastScenes(project: StudioProject, scenes: readonly FilmScene[]) {
  if (project.directorInput?.localCast === undefined) return;
  const voices = new Map(readLocalCast(project.directorInput.localCast).map(item => [item.speakerId,item.voice]));
  const checked = new Set<string>();
  for (const scene of scenes) {
    const turns = scene.speechTurns ?? [];
    if (!turns.length && (sceneSpeechText(scene) || scene.audioDataUrl || scene.voiceover)) throw Error('Lokale Rollen fehlen.');
    for (const turn of turns) {
      const voice = voices.get(turn.speakerId);
      if (!voice || turn.geminiVoice) throw Error('Unbekannte lokale Rolle.');
      if (!turn.audioAssetId && !scene.audioDataUrl && !scene.voiceover) continue;
      const asset = resolveLinkedRoleTake(project.assets,turn);
      if (!asset || !isLocalRoleTake(asset) || !matchesLocalRoleTake(asset,turn,voice)) throw Error('Rollenaufnahme passt nicht zur Besetzung.');
      if (!checked.has(asset.id)) {
        if (asset.audioDigest !== digest(asset.url) || !validWorkerWav(asset.url,asset.modelId)) throw Error('Beschädigte lokale Aufnahme.');
        checked.add(asset.id);
      }
    }
    if (!scene.audioDataUrl && !scene.voiceover) continue;
    const timeline = readCastTimeline(scene.voiceover?.castTimeline, turns);
    if (!scene.audioDataUrl || !timeline || scene.voiceover?.modelId !== CAST_VOICE_MODEL ||
        scene.voiceover.castSignature !== castSpeechSignature(turns) || scene.voiceover.sourceText !== sceneSpeechText(scene) ||
        timeline.audioDigest !== digest(scene.audioDataUrl)) throw Error('Lokaler Rollenmix oder seine Zeitdaten stimmen nicht.');
  }
}
