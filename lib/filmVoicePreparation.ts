import { readCastTimeline, type CastTimeline } from './castTimeline.mjs';
import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechIdentity, sceneSpeechText } from './sceneSpeech.ts';
import { hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
import { createVoiceCheckpoint, findVoiceReplacementSnapshot } from './voiceCheckpoint.ts';
import { sameSceneVoice } from '../src/zero/compiler/persistedSceneContract.ts';

export interface FilmVoicePreparationOptions {
  generate?: (scene: FilmScene, signal?: AbortSignal) => Promise<{ audioDataUrl: string; modelUsed?: string; castTimeline?: CastTimeline }>;
  /** Explicit request-local synthesis equivalence; no role or archive guessing. */
  voiceWorkKey?: (scene: FilmScene) => string | undefined;
  stopAfterError?: (error: unknown) => boolean;
  validate?(url: string, signal?: AbortSignal): Promise<boolean>;
  onGenerate?: (scene: FilmScene, index: number, total: number) => void;
  checkpoint?: (scene: FilmScene, signal?: AbortSignal) => Promise<void>;
  /** Only newly assigned archive recordings in previously empty persisted slots. */
  checkpointExisting?: (scene: FilmScene) => boolean;
  signal?: AbortSignal;
}

/** Select only stable, already selected narration adapters. Device AUTO can
 * change runtime while loading; do not merge its requests or any cast mix. */
export function narratorWorkIdentity(voice: StudioProject['directorVoice'], direction: string | undefined,
  options: { automaticDevice: boolean; alternate: boolean; localRoleFallback: boolean }): string | undefined {
  if (options.localRoleFallback || options.alternate ||
      (voice !== 'local' && voice !== 'piper' && (voice !== 'device' || options.automaticDevice))) return undefined;
  return JSON.stringify([voice, direction ?? null]);
}

/** Retain previously prepared speech and request only missing recordings. */
export async function completeFilmVoiceovers(input: readonly FilmScene[], options: FilmVoicePreparationOptions) {
  const scenes = input.map(scene => ({ ...scene }));
  const warnings: string[] = [];
  const check = () => {
    if (options.signal?.aborted) throw new DOMException('ZERO-Produktion wurde abgebrochen.', 'AbortError');
  };
  check();
  // Invalidate stale cast mixes even when synthesis is disabled or stops early.
  for (const scene of scenes) {
    if (!scene.audioDataUrl) continue;
    const turns = scene.speechTurns;
    const voice = scene.voiceover;
    if ((turns?.length && (voice?.modelId !== CAST_VOICE_MODEL ||
        voice.castSignature !== castSpeechSignature(turns) ||
        voice.sourceText !== sceneSpeechText(scene))) ||
        (!turns?.length && voice && (voice.modelId === CAST_VOICE_MODEL ||
          voice.sourceText.trim().replace(/\s+/gu, ' ') !== sceneSpeechText(scene).trim().replace(/\s+/gu, ' ')))) {
      scene.audioDataUrl = undefined;
      scene.voiceover = undefined;
      warnings.push(`Szene ${scene.index}: Veraltete Sprachaufnahme entfernt.`);
    }
  }
  // Resolve every existing take before spending quota. An archive access
  // failure is not evidence of corruption; propagate it without synthesis.
  if (options.validate) {
    for (let index = 0; index < scenes.length; index++) {
      check();
      const scene = scenes[index];
      if (!scene.audioDataUrl) continue;
      const usable = await options.validate(scene.audioDataUrl, options.signal);
      check();
      if (!usable) {
        warnings.push(`Szene ${scene.index}: Die vorhandene Sprecheraufnahme war stumm oder beschädigt und wird nicht verwendet.`);
        scenes[index] = { ...scene, audioDataUrl: undefined, voiceover: undefined };
      }
    }
  }
  // Checkpoint verified archived takes before the first synthesis request.
  // Legacy/non-inline audio without exact provenance remains on the normal save path.
  if (options.validate && options.checkpoint && options.checkpointExisting) {
    for (const scene of scenes) {
      check();
      if (!options.checkpointExisting(scene) || !createVoiceCheckpoint(scene)) continue;
      await options.checkpoint(scene, options.signal);
      check();
    }
  }
  let work = { requested: 0, accepted: 0, reused: 0, stopped: false };
  if (options.generate) {
    const generate = options.generate;
    work = await executeOrderedMediaWork(scenes.map((scene, index) => ({ scene, index })), {
      check,
      pending: ({ index }) => !scenes[index].audioDataUrl,
      key: ({ scene }) => {
        // Only a freshly validated, explicitly equivalent narrator take can be
        // reused. Role mixes have their own signature/asset identity path.
        if (!options.validate || scene.speechTurns?.length || scene.dialogueText?.trim()) return undefined;
        const sourceText = sceneSpeechText(scene);
        const identity = options.voiceWorkKey?.(scene);
        return sourceText && sourceText.length <= 5000 && identity ? JSON.stringify([sourceText, identity]) : undefined;
      },
      beforeRequest: ({ scene, index }) => {
        if (!sceneSpeechText(scene)) {
          warnings.push(`Szene ${scene.index}: kein Sprechertext vorhanden.`);
          return false;
        }
        options.onGenerate?.(scene, index, scenes.length);
        return true;
      },
      execute: async ({ scene }) => {
        const voice = await generate(scene, options.signal);
        check();
        if (!hasAudioDataUrl(voice?.audioDataUrl)) throw new Error('Der Sprachdienst lieferte keine gültige Audio-Data-URL.');
        if (scene.speechTurns?.length && voice.modelUsed !== CAST_VOICE_MODEL) throw new Error('Für diese Rollen sind getrennte Sprachaufnahmen erforderlich.');
        if (options.validate && !await options.validate(voice.audioDataUrl, options.signal)) {
          throw new Error('Der Sprachdienst lieferte eine stumme oder beschädigte Aufnahme.');
        }
        check();
        return voice;
      },
      reusable: voice => Boolean(voice.modelUsed?.trim() && voice.modelUsed.length <= 200 && voice.modelUsed !== CAST_VOICE_MODEL),
      accept: async ({ scene, index }, voice) => {
        const castTimeline=voice.modelUsed===CAST_VOICE_MODEL?readCastTimeline(voice.castTimeline,scene.speechTurns):undefined;
        // Keep legacy absence distinct from invalid supplied timing before a
        // checkpoint can mistake the new take for an accepted legacy recording.
        if (voice.castTimeline !== undefined && !castTimeline) throw new Error('Ungültige Sprecher-Zeitdaten in der neuen Sprachaufnahme. Keine weitere Sprachanfrage.');
        scenes[index] = { ...scene, audioDataUrl: voice.audioDataUrl,
          voiceover: voice.modelUsed ? { modelId: voice.modelUsed, sourceText: sceneSpeechText(scene),
            ...(scene.speechTurns?.length && { castSignature: castSpeechSignature(scene.speechTurns) }),
            ...(castTimeline?{castTimeline}:{}),
          } : undefined,
          status: 'Szenenbereit' };
        if (options.checkpoint) {
          if (!createVoiceCheckpoint(scenes[index])) throw new Error('Sprach-Checkpoint: Aufnahme ohne gültige Herkunft. Keine weitere Sprachanfrage.');
          await options.checkpoint(scenes[index], options.signal);
          check();
        }
      },
      onFailure: ({ scene }, error) => {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        const detail = error instanceof Error ? error.message : 'Unbekannter Sprachfehler';
        warnings.push(`Szene ${scene.index}: Voiceover nicht verfügbar – ${detail}`);
        if (options.stopAfterError?.(error)) {
          warnings.push('Sprachdienst nicht verfügbar; weitere Sprachanfragen werden für diese Episode übersprungen.');
          return true;
        }
        return false;
      },
    });
  }
  check();
  const voiceoversReady = scenes.filter(scene => Boolean(scene.audioDataUrl)).length;
  if (!options.generate) {
    warnings.push('Automatische Sprecher-Erstellung deaktiviert.' + (voiceoversReady ? ' Vorhandene Aufnahmen bleiben erhalten.' : ''));
  } else if (voiceoversReady === 0) {
    warnings.push('Kein Voiceover konnte mit einem freigegebenen kostenlosen Modell erzeugt werden.');
  }
  return { scenes, warnings, voiceoversReady, work };
}

/** Coordinate durable voice preparation for the existing film pipeline. Only
 * an explicit true from the persistence adapter acknowledges an early save.
 * Legacy adapters and replacements retain the ordinary partial-project save. */
export interface ProductionVoicePreparationOptions extends Omit<FilmVoicePreparationOptions, 'checkpoint' | 'checkpointExisting'> {
  requireVoiceover?: boolean;
  preserveProject?: boolean;
  saveCheckpoint?: (projectId: string, scene: FilmScene, signal?: AbortSignal) => Promise<boolean | void>;
  savePartialVoiceovers?: (projectId: string, scenes: FilmScene[], signal?: AbortSignal) => Promise<void>;
}

export async function prepareProductionVoiceovers(
  project: Pick<StudioProject, 'id' | 'status' | 'scenes'> & Partial<Pick<StudioProject, 'snapshots' | 'version'>>, input: readonly FilmScene[], options: ProductionVoicePreparationOptions,
) {
  // The partial-save path is positional; reject reordered or edited drafts
  // before making any request or checkpoint. Media assignment may only change
  // the existing scene's media, not its speaker identity or slot.
  if (input.length !== project.scenes.length || new Set(project.scenes.map(s => s.id)).size !== project.scenes.length ||
      Array.from(input).some((scene, index) => !scene || !scene.id || scene.id !== project.scenes[index]?.id ||
        sceneSpeechIdentity(scene) !== sceneSpeechIdentity(project.scenes[index]))) {
    throw new Error('Sprachvorbereitung: Szenen oder Sprecherzuordnung stimmen nicht mit dem gespeicherten Projekt überein.');
  }
  const originalById = new Map(project.scenes.map(scene => [scene.id, scene]));
  const confirmed = new Set<string>();
  const prepared = await completeFilmVoiceovers(input, {
    ...options,
    checkpointExisting: scene => {
      if (project.status === 'Exportiert') return false;
      const original = originalById.get(scene.id)!;
      if (!original.audioDataUrl) return true;
      return !sameSceneVoice(original, scene) && project.snapshots !== undefined && project.version !== undefined &&
        Boolean(findVoiceReplacementSnapshot({ snapshots: project.snapshots, version: project.version }, original));
    },
    checkpoint: !options.preserveProject && options.saveCheckpoint ? async (scene, signal) => {
      if (await options.saveCheckpoint!(project.id, scene, signal) === true) confirmed.add(scene.id);
    } : undefined,
  });
  const scenes = prepared.scenes;
  if (options.requireVoiceover && (!prepared.voiceoversReady || scenes.some(scene => sceneSpeechText(scene) && !scene.audioDataUrl))) {
    const failure = prepared.warnings.find(warning => warning.includes('Voiceover nicht verfügbar'))
      ?? 'Die gewählte deutsche Stimme konnte nicht für alle Szenen erzeugt werden.';
    const newTakes = scenes.filter((scene, index) => scene.audioDataUrl && !sameSceneVoice(project.scenes[index], scene));
    if (!options.preserveProject && newTakes.length) {
      if (!newTakes.every(scene => confirmed.has(scene.id))) {
        if (!options.savePartialVoiceovers) throw new Error(failure);
        try {
          const partialScenes = scenes.map((scene, index) => scene.audioDataUrl ? scene : project.scenes[index]);
          await options.savePartialVoiceovers(project.id, partialScenes, options.signal);
          options.signal?.throwIfAborted();
        } catch {
          options.signal?.throwIfAborted();
          throw new Error(`${failure} Fertige neue Aufnahmen konnten nicht im Projekt gesichert werden.`);
        }
      }
      throw new Error(`${failure} Fertige Aufnahmen sind gespeichert und werden beim Fortsetzen wiederverwendet.`);
    }
    throw new Error(failure);
  }
  return prepared;
}
