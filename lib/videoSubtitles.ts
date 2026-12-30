import { speechCaptionBoundaries } from './speechCaptionTiming.mjs';
import { sceneSpeechText, spokenGermanText } from './sceneSpeech.ts';
import { SOCIAL_SAFE_AREAS, type SafeArea } from './vendor/hyperframes/safeAreas.ts';

// The existing export targets all three services, so use the intersection of
// their lower guide bands. These are conservative ad guides, not live UI measurements.
const lowerBands = Object.values<SafeArea>(SOCIAL_SAFE_AREAS).map(area => {
  const [top, bottom, left, right] = area.clearBandsTopToBottom.at(-1)!;
  return { top: top / area.height, bottom: bottom / area.height, left: left / area.width, right: right / area.width };
});
export const portraitCaptionArea = Object.freeze({
  top: Math.max(...lowerBands.map(band => band.top)),
  bottom: Math.min(...lowerBands.map(band => band.bottom)),
  left: Math.max(...lowerBands.map(band => band.left)),
  right: Math.min(...lowerBands.map(band => band.right)),
});

export interface SubtitleScene {
  subtitleText?: string;
  narrationText?: string;
  dialogueText?: string;
}
export interface SubtitleFrameSpan { frameCount: number; }
export interface SubtitleCue { startFrame: number; endFrame: number; text: string; }
export interface SubtitleVoiceWindow { startSec: number; endSec: number; }

/** Estimated timing only: without word timestamps, distribute text over the scheduled audio window. */
export function buildVideoSubtitleCues(scenes: readonly SubtitleScene[], frames: readonly SubtitleFrameSpan[], fps: number, voiceDurations: ReadonlyMap<number, number | SubtitleVoiceWindow> = new Map(), voiceActivity: ReadonlyMap<number, Float32Array> = new Map(), castCaptions: ReadonlyMap<number, readonly SubtitleCue[]> = new Map()): SubtitleCue[][] {
  if (!Number.isInteger(fps) || fps <= 0 || scenes.length !== frames.length) throw new RangeError('Ungültige Untertitel-Timeline.');
  let frameStart = 0;
  return scenes.map((scene, index) => {
    const count = frames[index].frameCount;
    if (!Number.isSafeInteger(count) || count < 0 || frameStart + count > 1200 * fps) throw new RangeError('Ungültige Untertitel-Szenendauer.');
    const start = frameStart;
    frameStart += count;
    const text = (scene.subtitleText?.trim() || sceneSpeechText(scene)).replace(/\s+/gu, ' ');
    if (!text || count === 0) return [];
    const turns=castCaptions.get(index);
    // Keep an explicit custom subtitle untouched. Existing pagination is
    // reused within each actual role interval, never across role boundaries.
    if(turns?.length && text===turns.map(turn=>turn.text).join(' ').replace(/\s+/gu,' ').trim() &&
      turns.every((turn,i)=>Number.isInteger(turn.startFrame)&&Number.isInteger(turn.endFrame)&&turn.startFrame>=0&&turn.endFrame<=count&&
        turn.endFrame>turn.startFrame&&(!i||turn.startFrame>=turns[i-1].endFrame))){
      return turns.flatMap(turn=>buildVideoSubtitleCues([{subtitleText:turn.text}],[{frameCount:turn.endFrame-turn.startFrame}],fps)[0]
        .map(cue=>({...cue,startFrame:cue.startFrame+start+turn.startFrame,endFrame:cue.endFrame+start+turn.startFrame})));
    }
    const voice = voiceDurations.get(index);
    const voiceEnd = typeof voice === 'number' ? voice : voice?.endSec;
    const voiceStart = typeof voice === 'object' ? voice.startSec : 0;
    const hasVoiceWindow = Number.isFinite(voiceStart) && voiceStart >= 0 && typeof voiceEnd === 'number' && Number.isFinite(voiceEnd) && voiceEnd > voiceStart;
    const lead = hasVoiceWindow ? Math.min(count - 1, Math.floor(voiceStart * fps)) : 0;
    const available = hasVoiceWindow ? Math.min(count, Math.ceil(voiceEnd * fps)) - lead : count;
    const pages: string[] = [];
    // Keep clock readings together, and prefer a sentence/clause boundary
    // when the next page would otherwise begin in the middle of a phrase.
    const tokens = text.match(/(?:[01]?\d|2[0-3]):[0-5]\d Uhr(?=$|\s|[.,!?…:;"»”’)])\S*|\S+/gu) ?? [];
    for (let start = 0; start < tokens.length;) {
      let end = start;
      let words = 0;
      let lastBoundary = start;
      let page = '';
      while (end < tokens.length) {
        const token = tokens[end];
        const next = page ? `${page} ${token}` : token;
        const nextWords = words + token.split(' ').length;
        if (page && (nextWords > 7 || Array.from(next).length > 58)) break;
        page = next;
        words = nextWords;
        end++;
        if (/[,.!?…:;]["»”’)]*$/u.test(token)) lastBoundary = end;
      }
      if (end < tokens.length && lastBoundary > start) end = lastBoundary;
      pages.push(tokens.slice(start, end).join(' '));
      start = end;
    }
    // In extreme short scenes, combine pages instead of silently losing any text.
    const cueCount = Math.min(available, pages.length);
    const grouped = Array.from({length: cueCount}, (_, i) => pages.slice(Math.floor(i * pages.length / cueCount), Math.floor((i + 1) * pages.length / cueCount)).join(' '));
    const spokenCaptions = hasVoiceWindow &&
      text === sceneSpeechText(scene).replace(/\s+/gu, ' ');
    const weights = grouped.map(value => Array.from(spokenCaptions ? spokenGermanText(value) : value).length);
    const weightTotal = weights.reduce((sum, value) => sum + value, 0);
    const audioBoundaries = spokenCaptions ? speechCaptionBoundaries(weights, available, lead, voiceActivity.get(index), fps) : undefined;
    let weightSoFar = 0;
    let boundary = 0;
    return grouped.map((value, i) => {
      const from = boundary;
      weightSoFar += weights[i];
      // Reserve at least one frame per remaining cue; distribute the other frames by text length.
      boundary = audioBoundaries?.[i] ?? (i + 1 === cueCount ? available : i + 1 + Math.floor((available - cueCount) * weightSoFar / weightTotal));
      return {startFrame: start + lead + from, endFrame: start + lead + boundary, text: value};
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

/** Strict structure for ZERO-generated UTF-8 SRT artifacts. Times remain
 * estimates, not word alignment or evidence of actual spoken dialogue. */
export function readStudioSrt(text: string): { startMs:number; endMs:number; text:string }[] {
  const rows:{startMs:number;endMs:number;text:string}[]=[];
  const fail = () => new Error('SRT-Nummerierung, Zeitachse oder Text ungültig.');
  if (typeof text !== 'string' || !text || text.length > 48 * 1024 || new TextEncoder().encode(text).length > 48 * 1024 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) throw fail();
  const normalized = text.replace(/\r\n/gu, '\n');
  if (normalized.includes('\r')) throw fail();
  const blocks = normalized.replace(/\n$/u, '').split('\n\n');
  let endMs = 0;
  const timestamp = (value: string) => {
    const match = /^(\d{2}):([0-5]\d):([0-5]\d),(\d{3})$/u.exec(value);
    if (!match) throw fail();
    return ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(match[4]);
  };
  for (const [index, block] of blocks.entries()) {
    const [number, timing, ...lines] = block.split('\n');
    const match = /^(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})$/u.exec(timing ?? '');
    if (number !== String(index + 1) || !match || lines.length !== 1 || !lines[0].trim()) throw fail();
    const start = timestamp(match[1]), end = timestamp(match[2]);
    if (start < endMs || end <= start || end > 1200_000) throw fail();
    endMs = end;
    rows.push({startMs:start,endMs:end,text:lines[0]});
  }
  return rows;
}

export function inspectStudioSrt(text: string): { cues: number; endMs: number } {
  const rows=readStudioSrt(text);
  return {cues:rows.length,endMs:rows[rows.length-1].endMs};
}

/** Readable captions in the central social-video safe area, independent of resolution. */
export function drawCurrentSceneSubtitle(ctx: CanvasRenderingContext2D, width: number, height: number, subtitle: string): void {
  const text = subtitle.trim().replace(/\s+/gu, ' ');
  if (!text || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const portrait = height > width;
  const unit = Math.min(width, height);
  const left = width * (portrait ? portraitCaptionArea.left : 0.08);
  const right = width * (portrait ? 1 - portraitCaptionArea.right : 0.08);
  const padding = unit * 0.022;
  const maxWidth = width - left - right - 2 * padding;
  const maxHeight = height * (portrait ? portraitCaptionArea.bottom - portraitCaptionArea.top : 0.27) - 2 * padding;
  const bottom = height * (portrait ? portraitCaptionArea.bottom : 0.90);
  const center = (left + width - right) / 2;
  ctx.save();
  try {
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fontSize = unit * 0.05;
    const words = text.split(' ');
    const wrap = () => {
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
      const lines: string[] = [];
      let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = word; }
        else line = next;
      }
      if (line) lines.push(line);
      return lines;
    };
    let lines = wrap();
    // Dense legacy cues remain complete. Rewrap when reducing font size.
    for (let pass = 0; pass < 8 && lines.length * fontSize * 1.25 > maxHeight; pass++) {
      fontSize *= Math.min(0.9, maxHeight / (lines.length * fontSize * 1.25));
      lines = wrap();
    }
    const lineHeight = Math.min(fontSize * 1.25, maxHeight / lines.length);
    fontSize = Math.min(fontSize, lineHeight / 1.25);
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
    const blockHeight = lines.length * lineHeight + 2 * padding;
    const top = bottom - blockHeight;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillRect(left, top, width - left - right, blockHeight);
    ctx.fillStyle = '#F8FAFC';
    lines.forEach((line, i) => ctx.fillText(line, center, top + padding + (i + 0.5) * lineHeight, maxWidth));
  } finally { ctx.restore(); }
}
