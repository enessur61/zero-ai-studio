import type { FilmScene } from '../src/types/zero.ts';
import { sceneSpeechText } from './sceneSpeech.ts';

export interface FilmVoicePreparationOptions {
  generate?: (scene: FilmScene, signal?: AbortSignal) => Promise<{ audioDataUrl: string; modelUsed?: string }>;
  stopAfterError?: (error: unknown) => boolean;
  onGenerate?: (scene: FilmScene, index: number, total: number) => void;
  signal?: AbortSignal;
}

/** Retain previously prepared speech and request only missing recordings. */
export async function completeFilmVoiceovers(input: readonly FilmScene[], options: FilmVoicePreparationOptions) {
  const scenes = input.map(scene => ({ ...scene }));
  const warnings: string[] = [];
  const check = () => {
    if (options.signal?.aborted) throw new DOMException('ZERO-Produktion wurde abgebrochen.', 'AbortError');
  };
  check();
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
    try {
      const voice = await options.generate(scene, options.signal);
      check();
      if (!voice.audioDataUrl.startsWith('data:audio/')) throw new Error('Der Sprachdienst lieferte keine gültige Audio-Data-URL.');
      scenes[index] = { ...scene, audioDataUrl: voice.audioDataUrl,
        voiceover: voice.modelUsed ? { modelId: voice.modelUsed, sourceText } : undefined,
        status: 'Szenenbereit' };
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
  }
  check();
  const voiceoversReady = scenes.filter(scene => Boolean(scene.audioDataUrl)).length;
  if (!options.generate) {
    warnings.push('Automatische Sprecher-Erstellung deaktiviert.' + (voiceoversReady ? ' Vorhandene Aufnahmen bleiben erhalten.' : ''));
  } else if (voiceoversReady === 0) {
    warnings.push('Kein Voiceover konnte mit einem freigegebenen kostenlosen Modell erzeugt werden. Der Videoexport wird ohne Sprecher-Audio fortgesetzt.');
  }
  return { scenes, warnings, voiceoversReady };
}
