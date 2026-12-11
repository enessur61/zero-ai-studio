import { directedDissolve } from './animationTracks.ts';
import { cameraMotionProgress, resolveCameraTiming } from './animationTiming.ts';
export interface SpeechSamples {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** Compact frame-aligned amplitude cues, not phoneme or speaker recognition. */
export function speechMouthFrames(buffer: SpeechSamples, durationSec: number, playbackRate: number, fps: number, sourceOffsetSec = 0, smooth = true): Float32Array {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 1200 ||
      !Number.isFinite(playbackRate) || playbackRate <= 0 || playbackRate > 1.15 ||
      !Number.isFinite(sourceOffsetSec) || sourceOffsetSec < 0 ||
      !Number.isInteger(fps) || fps < 1 || fps > 60 ||
      !Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0 || buffer.sampleRate > 192000 ||
      !Number.isSafeInteger(buffer.length) || buffer.length < 1 ||
      !Number.isInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 8) return new Float32Array(0);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  if (channels.some(channel => channel.length !== buffer.length)) return new Float32Array(0);
  const count = Math.ceil(durationSec * fps);
  const out = new Float32Array(count);
  const sourcePerFrame = buffer.sampleRate * playbackRate / fps;
  const sourceOffset = Math.round(sourceOffsetSec * buffer.sampleRate);
  for (let frame = 0; frame < count; frame++) {
    const from = sourceOffset + Math.floor(frame * sourcePerFrame);
    const to = Math.min(buffer.length, sourceOffset + Math.ceil(Math.min((frame + 1) / fps, durationSec) * buffer.sampleRate * playbackRate));
    if (to <= from) continue;
    // Inspect the complete frame window: a fixed stride can alias PCM tones.
    // Use the strongest channel, not an average diluted by silent channels.
    let rms = 0;
    for (const channel of channels) {
      let energy = 0, samples = 0;
      for (let i = from; i < to; i++) {
        const sample = channel[i];
        if (Number.isFinite(sample)) { energy += sample * sample; samples++; }
      }
      if (samples) rms = Math.max(rms, Math.sqrt(energy / samples));
      if (rms >= 0.212) break; // The mouth cue is already saturated.
    }
    out[frame] = Math.max(0, Math.min(1, (rms - 0.012) * 5));
  }
  if (smooth) smoothSpeechMouthFrames(out, fps);
  return out;
}

/** In-place legacy smoothing; verified role envelopes are filtered first. */
export function smoothSpeechMouthFrames(out: Float32Array, fps: number): void {
  // Suppress one-frame flutter inside active speech only. Keep the first and
  // last active frame of each run, and all silent frames, exactly aligned.
  if (fps >= 20) {
    let previous = out[0];
    for (let frame = 1; frame + 1 < out.length; frame++) {
      const current = out[frame], next = out[frame + 1];
      if (previous > 0 && current > 0 && next > 0) {
        out[frame] = 0.75 * current + 0.125 * (previous + next);
      }
      previous = current;
    }
  }
}

interface ActorDialogueScene {
  narrationText?: string; dialogueText?: string; characterIds?: readonly string[];
  speechTurns?: readonly { speakerId: string; text: string }[];
}

/** Former prompt classification. Use only for exact historical archive/job
 * signature lookup, never as authorization for new actor animation. */
export function legacyActorDialogueForArchive(scene: ActorDialogueScene): boolean {
  if (scene.speechTurns?.length) {
    const actor = scene.characterIds?.length === 1 ? scene.characterIds[0] : undefined;
    return Boolean(actor && actor !== 'narrator' && scene.speechTurns.every(turn =>
      turn.speakerId === actor && turn.text.trim()));
  }
  return !scene.narrationText?.trim() && Boolean(scene.dialogueText?.trim());
}

/** Only animate an explicitly identified sole on-screen speaker. A mixed narrator/cast
 * recording cannot be attributed to the actor without per-turn timing metadata. */
export function hasActorDialogue(scene: ActorDialogueScene): boolean {
  const actor = scene.characterIds?.length === 1 ? scene.characterIds[0] : undefined;
  return Boolean(actor?.trim() && actor !== 'narrator' && legacyActorDialogueForArchive(scene));
}

export function mouthAtFrame(frames: Float32Array | undefined, frame: number): number {
  if (!frames || !Number.isInteger(frame) || frame < 0 || frame >= frames.length) return 0;
  return Math.max(0, Math.min(1, frames[frame] || 0));
}

/** Normalized pan with enough overscan to keep the canvas covered at every aspect ratio. */
export function cinematicCamera(movement: string, progress: number, context = '') {
  const ease = cameraMotionProgress(progress, resolveCameraTiming(movement, context));
  let zoom = 1, x = 0, y = 0;
  switch (movement) {
    case 'Langsamer Zoom-In': zoom = 1.02 + ease * 0.14; break;
    case 'Sanfter Zoom-Out': zoom = 1.16 - ease * 0.14; break;
    case 'Schwenk Links': zoom = 1.14; x = (0.5 - ease) * 0.12; break;
    case 'Schwenk Rechts': zoom = 1.14; x = (ease - 0.5) * 0.12; break;
    case 'Vertikaler Tilt': zoom = 1.14; y = (0.5 - ease) * 0.12; break;
  }
  return { zoom, x, y };
}

/** Source-over dissolves keep the outgoing opaque scene as the base layer. */
export function sceneTransitionAlphas(progress: number, context = ''): { previous: number; current: number } {
  const current = directedDissolve(progress, context);
  return { previous: 1, current };
}
