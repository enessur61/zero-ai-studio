import { acquireProjectVideoDecodeSource, type ClipByteIdentity } from './projectVideoDecodeSource.ts';
import { cameraAligned } from './clipCameraReview.ts';
import { hasActorDialogue, legacyActorDialogueForArchive } from './cinematicMotion.ts';
import { actorDirectionForLine, actorMotionDirection, isNarratorDirection } from './narratorDirection.ts';
import { readCastTimeline, sameCastTimeline, type CastTimeline } from './castTimeline.mjs';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText, type SceneSpeech } from './sceneSpeech.ts';

export interface ClipQualityReport {
  duration: number;
  width: number;
  height: number;
  meanFrameDifference: number;
  nearStatic: boolean;
  weakMotion?: 'global' | 'first' | 'last';
  cameraOnly?: 'both' | 'first' | 'last';
  /** Number of sampled frames with effectively no visible structure. */
  featurelessFrames?: number;
}

/** Conservative pixel diagnostic, not face detection or proof of quality.
 * A dark but textured image (including a silhouette) remains eligible. */
export function isFeaturelessVisualSample(pixels: Uint8ClampedArray): boolean {
  if (!pixels.length || pixels.length % 4) throw new Error('Ungültige Bildstichprobe.');
  const min = [255, 255, 255, 255], max = [0, 0, 0, 0];
  let visible = false;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    min[3] = Math.min(min[3], alpha); max[3] = Math.max(max[3], alpha);
    if (alpha < 16) continue;
    visible = true;
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], pixels[i + c]); max[c] = Math.max(max[c], pixels[i + c]);
    }
  }
  return !visible || max.every((value, channel) => value - min[channel] <= 4);
}

type MotionReview = Pick<ClipQualityReport, 'meanFrameDifference' | 'nearStatic' | 'weakMotion' | 'featurelessFrames' | 'cameraOnly'>;
function reviewClipSamples(frames: readonly Uint8ClampedArray[]): MotionReview {
  const motion = inspectClipSamples(frames);
  const featurelessFrames = frames.filter(isFeaturelessVisualSample).length;
  return { ...motion, ...(featurelessFrames > 0 && { featurelessFrames }) };
}

/** Report uncertainty without treating a deliberate fade or still shot as a
 * failed clip, or authorizing a replacement provider job. */
export function clipVisualReviewWarning(motion?: MotionReview): string | undefined {
  if (!motion) return 'Bewegungsstichprobe nicht verfügbar. Bewegung und Mimik sind nicht bestätigt.';
  if (motion.featurelessFrames) return `${motion.featurelessFrames}/3 Bildproben sind nahezu strukturlos. Bitte Bildinhalt, Bewegung und Mimik prüfen; absichtliche Blenden sind möglich.`;
  if (motion.nearStatic || motion.weakMotion) return 'Mindestens ein Bildpaar zeigt nach Farbausgleich kaum Veränderung. Bewegung und Mimik sind nicht bestätigt; eine absichtlich ruhige Einstellung ist möglich.';
  if(motion.cameraOnly){
    const when=motion.cameraOnly==='both'?'Bei beiden Bildpaaren':motion.cameraOnly==='first'?'Beim ersten Bildpaar':'Beim letzten Bildpaar';
    return when+' erklärt ein Schwenk oder Zoom fast die gesamte Veränderung. Prüfe, ob sich die Figuren wie beabsichtigt bewegen. Eine ruhige Einstellung kann gewollt sein.';
  }
}


/** RGB difference across three small decoded samples. A heuristic, not proof
 * of natural motion, facial identity, or lip sync. Intentional stillness is valid. */
export function inspectClipSamples(frames: readonly Uint8ClampedArray[]): Pick<ClipQualityReport, 'meanFrameDifference' | 'nearStatic' | 'weakMotion' | 'cameraOnly'> {
  if (frames.length !== 3 || !frames[0].length || frames[0].length % 4 || frames.some(frame => frame.length !== frames[0].length)) throw new Error('Ungültige Frame-Stichprobe.');
  // Remove uniform RGB offsets separately for each interval so a colour
  // flash cannot hide an unchanged shot. Reuse the same decoded samples.
  const pixels = frames[0].length / 4;
  const weak: boolean[] = [];
  let sum = 0;
  for (let frame = 1; frame < frames.length; frame++) {
    const current = frames[frame], previous = frames[frame - 1];
    const shift = [0, 0, 0];
    for (let i = 0; i < current.length; i++) {
      if (i % 4 === 3) continue;
      const delta = current[i] - previous[i];
      shift[i % 4] += delta;
      sum += Math.abs(delta);
    }
    let residual = 0;
    for (let i = 0; i < current.length; i++) {
      if (i % 4 !== 3) residual += Math.abs(current[i] - previous[i] - shift[i % 4] / pixels);
    }
    weak.push(residual / (pixels * 3 * 255) < 0.006);
  }
  const meanFrameDifference = sum / (2 * pixels * 3 * 255);
  const nearStatic = meanFrameDifference < 0.006;
  const weakMotion = weak[0] ? weak[1] ? 'global' : 'first' : weak[1] ? 'last' : undefined;
  if(nearStatic||weakMotion)return { meanFrameDifference, nearStatic, ...(!nearStatic && weakMotion && { weakMotion }) };
  const first=cameraAligned(frames[0],frames[1]),last=cameraAligned(frames[1],frames[2]);
  const cameraOnly=first?last?'both':'first':last?'last':undefined;
  return {meanFrameDifference,nearStatic,...(cameraOnly&&{cameraOnly})};
}

/** Sample decoded frames within the used interval without retaining the video. */
export async function inspectVideoFrames(
  url: string,
  signal?: AbortSignal,
  createVideo?: () => HTMLVideoElement,
  untilSec = Infinity,
  sample?: (video: HTMLVideoElement) => void,
  expected?: ClipByteIdentity,
): Promise<Pick<ClipQualityReport, 'duration' | 'width' | 'height'>> {
  signal?.throwIfAborted();
  if (untilSec !== Infinity && (!Number.isFinite(untilSec) || untilSec <= 0)) throw new RangeError('Ungültige Schnittdauer.');
  const source = await acquireProjectVideoDecodeSource(url, signal, undefined, expected);
  const deadline = AbortSignal.timeout(15000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let video: HTMLVideoElement;
  try { video = createVideo?.()??document.createElement('video'); } catch (error) { source.release(); throw error; }
  let attached=false;
  function wait(event: string, action: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: unknown) => {
        video.removeEventListener(event, ready);
        video.removeEventListener('error', failed);
        active.removeEventListener('abort', aborted);
        if (error !== undefined) reject(error); else resolve();
      };
      const ready = () => finish();
      const failed = () => finish(new Error(`KI-Clip: Frame konnte nicht dekodiert werden (MediaError ${video.error?.code ?? 'unbekannt'}).`));
      const aborted = () => finish(active.reason);
      if (active.aborted) { aborted(); return; }
      video.addEventListener(event, ready, { once: true });
      video.addEventListener('error', failed, { once: true });
      active.addEventListener('abort', aborted, { once: true });
      try { action(); } catch (error) { finish(error); }
    });
  }
  try {
    video.muted = true;
    video.playsInline = true;
    if(!createVideo&&sample&&video.ownerDocument?.body&&!video.isConnected){
      // Detached WebKit video elements can reach loadeddata and seeked
      // while exposing a transparent backing surface to drawImage.
      video.defaultMuted=true;
      video.tabIndex=-1;
      video.setAttribute('aria-hidden','true');
      video.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:1';
      video.ownerDocument.body.appendChild(video);
      attached=true;
    }
    video.preload = 'auto';
    await wait('loadeddata', () => { video.src = source.url; video.load(); });
    active.throwIfAborted();
    const { duration, videoWidth: width, videoHeight: height } = video;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error('KI-Clip enthält keine gültige Videotimeline.');
    const end = Math.min(duration, untilSec);
    for (const target of [0, end / 2, end - Math.min(0.05, end / 4)]) {
      active.throwIfAborted();
      if (Math.abs(video.currentTime - target) > 0.001) await wait('seeked', () => { video.currentTime = target; });
      if(attached&&typeof requestAnimationFrame==='function'){
        await new Promise<void>((resolve,reject)=>{
          const id=requestAnimationFrame(()=>{active.removeEventListener('abort',cancel);resolve();});
          function cancel(){cancelAnimationFrame(id);reject(active.reason);}
          if(active.aborted)cancel();
          else active.addEventListener('abort',cancel,{once:true});
        });
      }
      active.throwIfAborted();
      if (video.error || !Number.isFinite(video.duration) || Math.abs(video.duration - duration) > 0.001) {
        throw new Error('KI-Clip: Videotimeline hat sich während der Frameprüfung verändert oder konnte nicht dekodiert werden.');
      }
      if (video.readyState < 2 || video.seeking || !Number.isFinite(video.currentTime) || Math.abs(video.currentTime - target) > 0.15 || video.videoWidth !== width || video.videoHeight !== height) throw new Error('KI-Clip: Frame am erwarteten Zeitpunkt nicht verfügbar.');
      sample?.(video);
    }
    return { duration, width, height };
  } finally {
    try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* detached */ }
    if(attached)try{video.remove();}catch{ /* detached */ }
    source.release();
  }
}

export async function inspectGeneratedClip(blob: Blob, signal?: AbortSignal, createVideo?: () => HTMLVideoElement, createCanvas = () => document.createElement('canvas'), cutDurationSec = Infinity, onPicture?: (video:HTMLVideoElement)=>void): Promise<ClipQualityReport> {
  signal?.throwIfAborted();
  const canvas = createCanvas();
  canvas.width = canvas.height = 48;
  const url = URL.createObjectURL(blob);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('KI-Clip: Frameprüfung nicht verfügbar.');
    const frames: Uint8ClampedArray[] = [];
    const metrics = await inspectVideoFrames(url, signal, createVideo, cutDurationSec, video => {
      ctx.drawImage(video, 0, 0, 48, 48);
      frames.push(ctx.getImageData(0, 0, 48, 48).data);
      onPicture?.(video);
    });
    return { ...metrics, ...reviewClipSamples(frames) };
  } finally {
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

/** Review archived motion during the existing three-frame decode. Pixel
 * diagnostics may be unavailable, but decoder/seek failures remain terminal.
 * Do not change a historical signature or regenerate a static shot. */
export async function inspectArchivedClipQuality(
  url: string, cutDurationSec: number, signal?: AbortSignal,
  createVideo?: () => HTMLVideoElement, createCanvas = () => document.createElement('canvas'),
  expected?: ClipByteIdentity,
): Promise<Pick<ClipQualityReport, 'duration' | 'width' | 'height'> & { motion?: MotionReview }> {
  signal?.throwIfAborted();
  if (!Number.isFinite(cutDurationSec) || cutDurationSec <= 0) throw new RangeError('Ungültige Schnittdauer.');
  let canvas: HTMLCanvasElement | undefined;
  let ctx: CanvasRenderingContext2D | null = null;
  const frames: Uint8ClampedArray[] = [];
  try {
    try {
      canvas = createCanvas();
      canvas.width = canvas.height = 48;
      ctx = canvas.getContext('2d');
    } catch { ctx = null; }
    const metrics = await inspectVideoFrames(url, signal, createVideo, cutDurationSec, video => {
      if (!ctx) return;
      try {
        ctx.drawImage(video, 0, 0, 48, 48);
        frames.push(ctx.getImageData(0, 0, 48, 48).data);
      } catch { ctx = null; frames.length = 0; }
    }, expected);
    signal?.throwIfAborted();
    if (ctx) {
      try { return { ...metrics, motion: reviewClipSamples(frames) }; }
      catch { /* diagnostic samples were unavailable */ }
    }
    return metrics;
  } finally {
    if (canvas) { try { canvas.width = canvas.height = 0; } catch { /* detached */ } }
  }
}

/** Enhance new clips without changing authored action or cadence. Never cut
 * the original prompt to make room for a generic quality suffix. */
export function enhanceMotionPrompt(prompt: string, audioDriven: boolean, actorDialogue: boolean, facialDirection?: string): string {
  const guidance = 'Maintain consistent character identity, clothing and scene geometry across frames. Follow the requested movement, camera and visual cadence.';
  const performance = audioDriven ? ' Match visible mouth movement and expression to the supplied speech; no unrelated speaking.'
    : actorDialogue ? ' Preserve the visible character and use context-appropriate facial expression; follow the authored action.' : '';
  const suffix = guidance + performance;
  if (prompt.endsWith(suffix)) return prompt;
  const enhanced = prompt + ' ' + suffix;
  if (enhanced.length > 2000) return prompt;
  if (facialDirection && enhanced.length + 1 + facialDirection.length <= 2000) return enhanced + ' ' + facialDirection;
  return enhanced;
}

/** Strict actor classification for new work; old prompt variants are only
 * candidates for exact historical signature/asset lookup. */
export function prepareMotionPrompt(prompt: string, audioDriven: boolean, scene: Parameters<typeof hasActorDialogue>[0], facialDirection?: string) {
  const actor = hasActorDialogue(scene);
  const current = enhanceMotionPrompt(prompt, audioDriven, actor, facialDirection);
  const historical = legacyActorDialogueForArchive(scene);
  const historicalPrompts = new Set([current, enhanceMotionPrompt(prompt, audioDriven, actor)]);
  if (historical !== actor) {
    historicalPrompts.add(enhanceMotionPrompt(prompt, audioDriven, historical, facialDirection));
    historicalPrompts.add(enhanceMotionPrompt(prompt, audioDriven, historical));
  }
  historicalPrompts.add(prompt);
  return { prompt: current, historicalPrompts };
}

type PerformanceScene = SceneSpeech & {
  title: string;
  characterIds?: readonly string[];
  voiceover?: { modelId: string; sourceText: string; castSignature?: string; castTimeline?: CastTimeline };
};

/** Match neural facial direction to the one visible speaker's recorded cast.
 * Earlier text-derived directions remain eligible only for exact signed reuse. */
export function prepareDirectorPerformancePrompt(
  prompt: string, audioDriven: boolean, scene: PerformanceScene, mixedActor?: string, verifiedClock?: CastTimeline,
) {
  if (!audioDriven) return prepareMotionPrompt(prompt, false, scene);
  const turns = scene.speechTurns ?? [];
  const mixedTurns = mixedActor ? turns.filter(turn => turn.speakerId === mixedActor) : [];
  const mixedDirections = [...new Set(mixedTurns.map(turn => turn.performance).filter(isNarratorDirection))];
  const legacy = actorMotionDirection(mixedDirections.length === 1 ? mixedDirections[0] :
    actorDirectionForLine(scene, mixedActor ? mixedTurns.map(turn => turn.text).join(' ') : sceneSpeechText(scene)));
  const voice = scene.voiceover;
  const soleActor = scene.characterIds?.length === 1 ? scene.characterIds[0] : undefined;
  const saved = turns[0]?.performance;
  const hasExactActorPerformance = !mixedActor && soleActor && soleActor !== 'narrator' && isNarratorDirection(saved) &&
    turns.every(turn => turn.speakerId === soleActor && turn.performance === saved) &&
    voice?.modelId === CAST_VOICE_MODEL && voice.sourceText === sceneSpeechText(scene) && voice.castSignature === castSpeechSignature(turns);
  const direction = hasExactActorPerformance ? actorMotionDirection(saved) ?? legacy : legacy;
  const current = prepareMotionPrompt(prompt, true, scene, direction);
  if (direction !== legacy) {
    for (const candidate of prepareMotionPrompt(prompt, true, scene, legacy).historicalPrompts) current.historicalPrompts.add(candidate);
  }
  // The actual role mix has already been checked against its bytes and PCM.
  // Use only the visible actor's authored directions, in recorded turn order.
  // Do not infer frame timestamps from a possibly fitted provider WAV.
  if (verifiedClock && soleActor && soleActor !== 'narrator' && (!mixedActor || mixedActor === soleActor) &&
      voice?.modelId === CAST_VOICE_MODEL && voice.sourceText === sceneSpeechText(scene) &&
      voice.castSignature === castSpeechSignature(turns) && readCastTimeline(verifiedClock, turns) &&
      sameCastTimeline(voice.castTimeline, verifiedClock, turns) &&
      (mixedActor || turns.every(turn => turn.speakerId === soleActor))) {
    const directions = turns.filter(turn => turn.speakerId === soleActor).map(turn => actorMotionDirection(turn.performance));
    const ordered = directions.filter((value, index) => index === 0 || value !== directions[index - 1]);
    if (directions.every(Boolean) && ordered.length > 1 && ordered.length <= 4) {
      const sequence = "Follow the visible actor's facial cues in spoken order: " + ordered.map((cue, index) => `${index + 1}) ${cue}`).join(' ') + ' Rest the mouth during pauses.';
      const candidate = enhanceMotionPrompt(prompt, true, hasActorDialogue(scene), sequence);
      if (candidate.endsWith(sequence)) return { prompt: candidate, historicalPrompts: current.historicalPrompts };
    }
  }
  return current;
}
