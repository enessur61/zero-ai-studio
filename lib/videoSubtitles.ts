import { sceneSpeechText } from './sceneSpeech.ts';

export interface SubtitleScene {
  subtitleText?: string;
  narrationText?: string;
  dialogueText?: string;
}
export interface SubtitleFrameSpan { frameCount: number; }
export interface SubtitleCue { startFrame: number; endFrame: number; text: string; }

/** Estimated timing only: without word timestamps, distribute text over the scheduled audio window. */
export function buildVideoSubtitleCues(scenes: readonly SubtitleScene[], frames: readonly SubtitleFrameSpan[], fps: number, voiceDurations: ReadonlyMap<number, number> = new Map()): SubtitleCue[][] {
  if (!Number.isInteger(fps) || fps <= 0 || scenes.length !== frames.length) throw new RangeError('Ungültige Untertitel-Timeline.');
  let frameStart = 0;
  return scenes.map((scene, index) => {
    const count = frames[index].frameCount;
    if (!Number.isSafeInteger(count) || count < 0 || frameStart + count > 1200 * fps) throw new RangeError('Ungültige Untertitel-Szenendauer.');
    const start = frameStart;
    frameStart += count;
    const text = (scene.subtitleText?.trim() || sceneSpeechText(scene)).replace(/\s+/gu, ' ');
    if (!text || count === 0) return [];
    const voice = voiceDurations.get(index);
    const available = typeof voice === 'number' && Number.isFinite(voice) && voice > 0 ? Math.min(count, Math.max(1, Math.ceil(voice * fps))) : count;
    const pages: string[] = [];
    let page = '';
    let words = 0;
    for (const word of text.split(' ')) {
      if (page && (words >= 7 || Array.from(page + ' ' + word).length > 58)) {
        pages.push(page);
        page = '';
        words = 0;
      }
      page += (page ? ' ' : '') + word;
      words++;
    }
    if (page) pages.push(page);
    // In extreme short scenes, combine pages instead of silently losing any text.
    const cueCount = Math.min(available, pages.length);
    const grouped = Array.from({length: cueCount}, (_, i) => pages.slice(Math.floor(i * pages.length / cueCount), Math.floor((i + 1) * pages.length / cueCount)).join(' '));
    const weights = grouped.map(value => Array.from(value).length);
    const weightTotal = weights.reduce((sum, value) => sum + value, 0);
    let weightSoFar = 0;
    let boundary = 0;
    return grouped.map((value, i) => {
      const from = boundary;
      weightSoFar += weights[i];
      // Reserve at least one frame per remaining cue; distribute the other frames by text length.
      boundary = i + 1 === cueCount ? available : i + 1 + Math.floor((available - cueCount) * weightSoFar / weightTotal);
      return {startFrame: start + from, endFrame: start + boundary, text: value};
    });
  });
}

export function subtitleAtFrame(cues: readonly SubtitleCue[], frame: number): string {
  return cues.find(cue => frame >= cue.startFrame && frame < cue.endFrame)?.text ?? '';
}

function srtTimestamp(frame: number, fps: number): string {
  const ms = Math.round(frame * 1000 / fps);
  const pad = (n: number, digits = 2) => String(n).padStart(digits, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export function videoSubtitlesToSrt(cues: readonly (readonly SubtitleCue[])[], fps: number): string {
  return cues.flat().map((cue, i) => `${i + 1}\n${srtTimestamp(cue.startFrame, fps)} --> ${srtTimestamp(cue.endFrame, fps)}\n${cue.text}`).join('\n\n');
}
