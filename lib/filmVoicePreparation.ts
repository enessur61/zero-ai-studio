import type { FilmScene } from '../src/types/zero.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from './sceneSpeech.ts';

export interface FilmVoicePreparationOptions {
  generate?: (scene: FilmScene, signal?: AbortSignal) => Promise<{ audioDataUrl: string; modelUsed?: string }>;
  stopAfterError?: (error: unknown) => boolean;
  validate?(url: string, signal?: AbortSignal): Promise<boolean>;
  onGenerate?: (scene: FilmScene, index: number, total: number) => void;
  checkpoint?: (scene: FilmScene, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

/** Check the generated envelope even when browser audio decoding is unavailable. */
function hasGeneratedAudioDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const separator = value.indexOf(',');
  const payloadLength = value.length - separator - 1;
  return separator > 0 && payloadLength > 0 && payloadLength % 4 === 0 &&
    /^data:audio\/[a-zA-Z0-9][a-zA-Z0-9.+-]*;base64,[A-Za-z0-9+/]+={0,2}(?![\s\S])/u.test(value);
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
  for (let index = 0; options.generate && index < scenes.length; index++) {
    check();
    const scene = scenes[index];
    if (scene.audioDataUrl) continue;
    const sourceText = sceneSpeechText(scene);
    if (!sourceText) {
      warnings.push(`Szene ${scene.index}: kein Sprechertext vorhanden.`);
      continue;
    }
    options.onGenerate?.(scene, index, scenes.length);
    check();
    let completed = false;
    try {
      const voice = await options.generate(scene, options.signal);
      check();
      if (!hasGeneratedAudioDataUrl(voice?.audioDataUrl)) throw new Error('Der Sprachdienst lieferte keine gültige Audio-Data-URL.');
      if (scene.speechTurns?.length && voice.modelUsed !== CAST_VOICE_MODEL) throw new Error('Für diese Rollen sind getrennte Sprachaufnahmen erforderlich.');
      if (options.validate && !await options.validate(voice.audioDataUrl, options.signal)) {
        throw new Error('Der Sprachdienst lieferte eine stumme oder beschädigte Aufnahme.');
      }
      check();
      scenes[index] = { ...scene, audioDataUrl: voice.audioDataUrl,
        voiceover: voice.modelUsed ? { modelId: voice.modelUsed, sourceText,
          ...(scene.speechTurns?.length && { castSignature: castSpeechSignature(scene.speechTurns) }),
        } : undefined,
        status: 'Szenenbereit' };
      completed = true;
    } catch (error) {
      check();
      if (error instanceof Error && error.name === 'AbortError') throw error;
      const detail = error instanceof Error ? error.message : 'Unbekannter Sprachfehler';
      warnings.push(`Szene ${scene.index}: Voiceover nicht verfügbar – ${detail}`);
      if (options.stopAfterError?.(error)) {
        warnings.push('Sprachdienst nicht verfügbar; weitere Sprachanfragen werden für diese Episode übersprungen.');
        break;
      }
    }
    // Persistence errors are terminal, not provider failures. Do not spend
    // another free request while the current recording is unconfirmed.
    if (completed && options.checkpoint) {
      await options.checkpoint(scenes[index], options.signal);
      check();
    }
  }
  check();
  const voiceoversReady = scenes.filter(scene => Boolean(scene.audioDataUrl)).length;
  if (!options.generate) {
    warnings.push('Automatische Sprecher-Erstellung deaktiviert.' + (voiceoversReady ? ' Vorhandene Aufnahmen bleiben erhalten.' : ''));
  } else if (voiceoversReady === 0) {
    warnings.push('Kein Voiceover konnte mit einem freigegebenen kostenlosen Modell erzeugt werden.');
  }
  return { scenes, warnings, voiceoversReady };
}
